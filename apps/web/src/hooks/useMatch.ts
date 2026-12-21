import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  Ball,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchState,
  Prediction,
  WsMessage,
} from "@krikbuzz/shared";
import { api, ApiError, type BattingStat, type BowlingStat, type MatchBundle } from "../lib/api";
import {
  appendChat,
  applyCommentary,
  mergeBalls,
  upsertBall,
  MatchSocket,
  defaultSocketUrl,
  type ConnectionStatus,
} from "../lib/ws";
import { loadScorecard, saveScorecard } from "../lib/storage";

export interface MyPredictionResult {
  innings: number;
  over: number;
  runs: number;
  bucket: string;
  points: number;
  at: number;
}

export interface MatchView {
  state: MatchState | null;
  balls: Ball[];
  chat: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  summaries: InningsSummary[];
  myPredictions: Prediction[];
  scorecard: { batting: BattingStat[]; bowling: BowlingStat[] } | null;
  loading: boolean;
  /** Fatal load error (no cached scorecard to fall back to). */
  error: string | null;
  /** True when showing a cached scorecard because the server is unreachable. */
  offline: boolean;
  savedAt: string | null;
  status: ConnectionStatus;
  latestBall: Ball | null;
  myResult: MyPredictionResult | null;
}

const EMPTY: MatchView = {
  state: null,
  balls: [],
  chat: [],
  leaderboard: [],
  summaries: [],
  myPredictions: [],
  scorecard: null,
  loading: true,
  error: null,
  offline: false,
  savedAt: null,
  status: "connecting",
  latestBall: null,
  myResult: null,
};

function bundleToView(bundle: MatchBundle): Partial<MatchView> {
  const currentCycle = bundle.state.cycle;
  return {
    state: bundle.state,
    balls: bundle.recentBalls.filter((ball) => ball.cycle === currentCycle),
    chat: bundle.chat,
    leaderboard: bundle.leaderboard,
    summaries: bundle.summaries.filter((summary) => summary.cycle === currentCycle),
    myPredictions: bundle.myPredictions,
    scorecard: bundle.scorecard,
    loading: false,
    error: null,
    offline: false,
    savedAt: new Date().toISOString(),
  };
}

/**
 * Loads the match snapshot, then keeps it live over the WebSocket. All state
 * transitions are applied through `update`, which also updates a ref so that
 * messages arriving in the same tick always see the latest view.
 */
export function useMatch(matchId: string, token: string | null, userId: string | null) {
  const [view, setView] = useState<MatchView>(EMPTY);
  const viewRef = useRef<MatchView>(EMPTY);
  const [retryKey, setRetryKey] = useState(0);

  const update = useCallback((updater: (previous: MatchView) => MatchView) => {
    const next = updater(viewRef.current);
    if (next === viewRef.current) return;
    viewRef.current = next;
    setView(next);
  }, []);

  useEffect(() => {
    // Reset when switching matches / accounts.
    viewRef.current = { ...EMPTY };
    setView({ ...EMPTY });

    let disposed = false;
    let socket: MatchSocket | null = null;
    let currentToken = token;

    const cached = loadScorecard(matchId);
    if (cached) {
      update((prev) => ({
        ...prev,
        state: cached.state,
        balls: cached.recentBalls,
        chat: cached.chat,
        leaderboard: cached.leaderboard,
        summaries: cached.summaries,
        savedAt: cached.savedAt,
        offline: true,
        loading: true,
      }));
    }

    const persist = () => {
      const snapshot = viewRef.current;
      if (!snapshot.state) return;
      saveScorecard(matchId, {
        state: snapshot.state,
        recentBalls: snapshot.balls,
        leaderboard: snapshot.leaderboard,
        chat: snapshot.chat,
        summaries: snapshot.summaries,
      });
    };

    const sync = async () => {
      if (disposed) return;
      try {
        const bundle = await api.state(matchId, currentToken);
        if (disposed) return;
        update((prev) => {
          const base = bundleToView(bundle);
          const sameCycle = prev.state?.cycle === bundle.state.cycle;
          return {
            ...prev,
            ...base,
            balls: sameCycle ? mergeBalls(prev.balls, base.balls ?? []).filter((ball) => ball.cycle === bundle.state.cycle) : (base.balls ?? []),
            status: prev.status,
            latestBall: sameCycle ? prev.latestBall : null,
            savedAt: new Date().toISOString(),
          };
        });
        persist();
      } catch {
        // Keep the current live view; the socket will keep trying.
      }
    };

    const refreshPredictions = async () => {
      if (!currentToken || disposed) return;
      try {
        const result = await api.myPredictions(matchId, currentToken);
        if (disposed) return;
        update((prev) => ({ ...prev, myPredictions: result.predictions }));
      } catch {
        // Non-fatal: the next sync will pick them up.
      }
    };

    const applyBall = (ball: Ball) => {
      update((prev) => {
        const state = prev.state;
        if (!state) return prev;

        // A late ball from an older demo cycle: ignore it.
        if (ball.cycle < state.cycle) return prev;

        // The client missed a cycle reset while offline. Adopt the new cycle
        // immediately, then let sync() fill in the authoritative snapshot.
        if (ball.cycle > state.cycle) {
          const adopted: MatchState = {
            ...state,
            cycle: ball.cycle,
            status: "live",
            currentInnings: ball.innings,
            currentOver: ball.over,
            result: null,
            lastSeq: ball.seq,
            score: ball.score,
            // Teams/target are refreshed by sync() right after.
            innings: null,
          };
          return {
            ...prev,
            state: adopted,
            balls: [ball],
            latestBall: ball,
            summaries: [],
            myPredictions: [],
            myResult: null,
          };
        }

        const overComplete = ball.legal && ball.ballInOver === 6;
        const inningsChanged = ball.innings !== state.currentInnings;
        const nextState: MatchState = {
          ...state,
          lastSeq: ball.seq,
          score: ball.score,
          currentInnings: ball.innings,
          currentOver: overComplete && !inningsChanged ? ball.over + 1 : ball.over,
          innings: state.innings
            ? {
                ...state.innings,
                innings: ball.innings,
                runs: ball.score.runs,
                wickets: ball.score.wickets,
                legalBalls: ball.score.legalBalls,
                overs: ball.score.overs,
                runRate: ball.score.runRate,
              }
            : state.innings,
        };

        return {
          ...prev,
          state: nextState,
          balls: upsertBall(prev.balls, ball),
          latestBall: ball,
        };
      });
      persist();
    };

    const handleMessage = (message: WsMessage) => {
      if (disposed) return;
      switch (message.type) {
        case "hello": {
          update((prev) => ({ ...prev, state: message.state, offline: false }));
          break;
        }
        case "ball": {
          const ball = message as unknown as Ball;
          const before = viewRef.current;
          applyBall(ball);
          // Cycle rollover or an innings change: fetch the authoritative state.
          if (before.state && (ball.cycle > before.state.cycle || ball.innings !== before.state.currentInnings)) {
            void sync();
          }
          break;
        }
        case "commentary": {
          update((prev) => ({
            ...prev,
            balls: applyCommentary(prev.balls, message.seq, message.text),
            latestBall:
              prev.latestBall && prev.latestBall.seq === message.seq
                ? { ...prev.latestBall, commentary: message.text }
                : prev.latestBall,
          }));
          persist();
          break;
        }
        case "chat": {
          update((prev) => ({ ...prev, chat: appendChat(prev.chat, message.message) }));
          break;
        }
        case "leaderboard": {
          update((prev) => ({ ...prev, leaderboard: message.entries }));
          break;
        }
        case "prediction_result": {
          const mine = userId ? message.results.find((result) => result.userId === userId) : undefined;
          if (mine) {
            update((prev) => ({
              ...prev,
              myResult: {
                innings: message.innings,
                over: message.over,
                runs: message.runs,
                bucket: message.bucket,
                points: mine.points,
                at: Date.now(),
              },
            }));
          }
          if (userId && message.results.length > 0) {
            void refreshPredictions();
            void sync();
          }
          break;
        }
        case "innings_summary": {
          update((prev) => {
            const exists = prev.summaries.some(
              (item) => item.cycle === message.summary.cycle && item.innings === message.summary.innings,
            );
            if (exists) return prev;
            return {
              ...prev,
              summaries: [...prev.summaries, message.summary].sort((a, b) => a.innings - b.innings),
            };
          });
          persist();
          break;
        }
        case "match_state": {
          const previous = viewRef.current.state;
          update((prev) => ({
            ...prev,
            state: message.state,
            offline: false,
          }));
          const changed =
            !previous ||
            previous.currentInnings !== message.state.currentInnings ||
            previous.cycle !== message.state.cycle ||
            previous.status !== message.state.status;
          if (changed) void sync();
          break;
        }
        case "match_reset": {
          update((prev) => ({
            ...prev,
            state: message.state,
            balls: [],
            latestBall: null,
            summaries: [],
            myPredictions: [],
            myResult: null,
            scorecard: null,
            offline: false,
          }));
          persist();
          void sync();
          break;
        }
        default:
          break;
      }
    };

    const boot = async () => {
      try {
        const bundle = await api.state(matchId, currentToken);
        if (disposed) return;
        update((prev) => ({
          ...prev,
          ...bundleToView(bundle),
          status: prev.status,
          latestBall: null,
        }));
        persist();

        let wasReconnect = false;
        socket = new MatchSocket({
          url: defaultSocketUrl(),
          matchId,
          since: bundle.state.lastSeq,
          onMessage: handleMessage,
          onStatus: (status) => {
            if (disposed) return;
            update((prev) => ({ ...prev, status }));
          },
          onReconnect: () => {
            // Balls are replayed by the socket; chat, leaderboard and
            // predictions are not, so pull a fresh snapshot on every reconnect.
            if (wasReconnect) void sync();
            wasReconnect = true;
            void sync();
          },
        });
        socket.start();
      } catch (error) {
        if (disposed) return;
        const message =
          error instanceof ApiError ? error.message : "Something went wrong while loading the match.";
        update((prev) => {
          if (prev.state) {
            // Cached offline scorecard is available.
            return { ...prev, loading: false, offline: true, error: null, status: "offline" };
          }
          return { ...prev, loading: false, error: message, status: "offline" };
        });
      }
    };

    void boot();

    return () => {
      disposed = true;
      socket?.stop();
    };
  }, [matchId, token, userId, retryKey, update]);

  // Keep chat/leaderboard fresh when the tab comes back to the foreground.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const current = viewRef.current;
      if (!current.state || current.offline) return;
      api
        .state(matchId, token)
        .then((bundle) => {
          update((prev) => {
            if (!prev.state || prev.state.cycle !== bundle.state.cycle) return prev;
            return {
              ...prev,
              state: bundle.state,
              chat: bundle.chat,
              leaderboard: bundle.leaderboard,
              summaries: bundle.summaries,
              myPredictions: bundle.myPredictions,
              scorecard: bundle.scorecard,
              offline: false,
            };
          });
        })
        .catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [matchId, token, update]);

  const retry = useCallback(() => setRetryKey((key) => key + 1), []);

  const addPrediction = useCallback(
    (prediction: Prediction) => {
      update((prev) => {
        const others = prev.myPredictions.filter(
          (item) => !(item.innings === prediction.innings && item.over === prediction.over),
        );
        return {
          ...prev,
          myPredictions: [...others, prediction].sort((a, b) => a.over - b.over),
        };
      });
    },
    [update],
  );

  const dismissResult = useCallback(() => {
    update((prev) => ({ ...prev, myResult: null }));
  }, [update]);

  return { view, retry, addPrediction, dismissResult };
}
