import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  Ball,
  ChatMessage,
  InningsCard,
  InningsSummary,
  LeaderboardEntry,
  MatchState,
  Prediction,
  WsMessage,
} from "@krikbuzz/shared";
import { api, ApiError, type MatchBundle } from "../lib/api";
import {
  appendChat,
  applyCommentary,
  mergeBalls,
  upsertBall,
  MatchSocket,
  defaultSocketUrl,
  type ConnectionStatus,
} from "../lib/ws";
import { stateAfterBall } from "../lib/format";
import { applyBallToCards } from "../lib/scorecard";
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
  scorecard: InningsCard[];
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
  scorecard: [],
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
    summaries: bundle.summaries,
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
    // An automatic retry keeps an error on screen instead of flashing the skeleton.
    const initial = { ...EMPTY, error: retryKey > 0 ? viewRef.current.error : null };
    initial.loading = initial.error === null;
    viewRef.current = initial;
    setView(initial);

    let disposed = false;
    let socket: MatchSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const retryNow = () => setRetryKey((key) => key + 1);
    const currentToken = token;

    const cached = loadScorecard(matchId);
    if (cached) {
      update((prev) => ({
        ...prev,
        state: cached.state,
        balls: cached.recentBalls,
        chat: cached.chat,
        leaderboard: cached.leaderboard,
        summaries: cached.summaries,
        scorecard: cached.scorecard,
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
        scorecard: snapshot.scorecard,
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
          // Live balls overtook this snapshot; keep them and take the rest.
          const stale = sameCycle && (prev.state?.lastSeq ?? 0) > bundle.state.lastSeq;
          return {
            ...prev,
            ...base,
            ...(stale && prev.state
              ? {
                  state: {
                    ...prev.state,
                    innings:
                      [prev.state.innings, bundle.state.innings].find(
                        (innings) => innings?.innings === prev.state?.currentInnings,
                      ) ?? prev.state.innings,
                  },
                  scorecard: prev.scorecard,
                }
              : {}),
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

    const applyBall = (ball: Ball, batting?: MatchState["batting"]) => {
      update((prev) => {
        const state = prev.state;
        if (!state) return prev;

        // A late ball from an older demo cycle: ignore it.
        if (ball.cycle < state.cycle) return prev;

        // A snapshot already counted this ball; it only fills the feed.
        if (ball.seq <= state.lastSeq) return { ...prev, balls: upsertBall(prev.balls, ball) };

        const newCycle = ball.cycle > state.cycle;
        const base: MatchState = newCycle
          ? // We missed the restart while offline. Adopt the new match now and
            // let sync() fill in teams and target.
            { ...state, cycle: ball.cycle, status: "live", result: null, innings: null }
          : state;
        const battingTeam = ball.innings === 1 ? state.teamA : state.teamB;
        return {
          ...prev,
          state: stateAfterBall(base, ball, batting),
          balls: newCycle ? [ball] : upsertBall(prev.balls, ball),
          scorecard: applyBallToCards(newCycle ? [] : prev.scorecard, ball, battingTeam),
          latestBall: ball,
          ...(newCycle
            ? { myPredictions: prev.myPredictions.filter((item) => item.cycle >= ball.cycle), myResult: null }
            : {}),
        };
      });
      persist();
    };

    const handleMessage = (message: WsMessage) => {
      if (disposed) return;
      switch (message.type) {
        case "hello": {
          // Balls we missed follow this message. Until they are applied, keep our
          // own seq so each one is still added to the scorecard.
          update((prev) => ({
            ...prev,
            state: prev.state ? { ...prev.state, lastSeq: Math.min(prev.state.lastSeq, message.seq) } : message.state,
            offline: false,
          }));
          break;
        }
        case "ball": {
          const { type: _type, batting, ...ball } = message;
          const before = viewRef.current;
          applyBall(ball, batting);
          // Cycle rollover or an innings change: fetch the authoritative state.
          if (before.state && (ball.cycle > before.state.cycle || ball.innings !== before.state.currentInnings)) {
            void sync();
          }
          break;
        }
        case "commentary": {
          update((prev) => ({
            ...prev,
            balls: applyCommentary(prev.balls, message.seq, message.text, message.source),
            latestBall:
              prev.latestBall && prev.latestBall.seq === message.seq
                ? { ...prev.latestBall, commentary: message.text, commentarySource: message.source }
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
          // Only fans who predicted refetch. If everyone did, each over would
          // end with the whole crowd hitting the API at once.
          if (mine) void refreshPredictions();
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
              summaries: [...prev.summaries, message.summary].sort((a, b) => a.cycle - b.cycle || a.innings - b.innings),
            };
          });
          persist();
          break;
        }
        case "match_state": {
          const previous = viewRef.current.state;
          update((prev) => ({
            ...prev,
            state: { ...message.state, lastSeq: prev.state?.lastSeq ?? message.state.lastSeq },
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
            myPredictions: prev.myPredictions.filter((item) => item.cycle >= message.cycle),
            scorecard: [],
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
            void sync();
          },
        });
        socket.start();
      } catch (error) {
        if (disposed) return;
        const message =
          error instanceof ApiError ? error.message : "Something went wrong while loading the match.";
        // Try again by ourselves; a fan should not have to notice and press a button.
        if (!(error instanceof ApiError && error.status === 404)) {
          retryTimer = setTimeout(() => setRetryKey((key) => key + 1), 5000);
          window.addEventListener("online", retryNow, { once: true });
        }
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
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener("online", retryNow);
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
            // Balls that arrived while this was loading are newer than the snapshot.
            if (!prev.state || prev.state.lastSeq > bundle.state.lastSeq) return prev;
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
          (item) => !(item.cycle === prediction.cycle && item.innings === prediction.innings && item.over === prediction.over),
        );
        return {
          ...prev,
          myPredictions: [...others, prediction].sort((a, b) => a.cycle - b.cycle || a.innings - b.innings || a.over - b.over),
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
