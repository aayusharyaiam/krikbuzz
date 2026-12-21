import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { AskPanel } from "../components/AskPanel";
import { BallFeed } from "../components/BallFeed";
import { ChatPanel } from "../components/ChatPanel";
import { LeaderboardPanel } from "../components/LeaderboardPanel";
import { PredictPanel } from "../components/PredictPanel";
import { Scoreboard } from "../components/Scoreboard";
import { ScorecardPanel } from "../components/ScorecardPanel";
import { Tabs, type TabItem } from "../components/Tabs";
import { useMatch } from "../hooks/useMatch";
import { api, ApiError } from "../lib/api";
import { ballAnnouncement } from "../lib/format";
import type { ConnectionStatus } from "../lib/ws";

const NOTIFY_KEY = "krikbuzz.notify.v1";

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
  closed: "Disconnected",
};

const ICONS = {
  live: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 12h4l2.5-7 5 14L17 12h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  predict: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4V5Z" strokeLinejoin="round" />
    </svg>
  ),
  ask: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" strokeLinejoin="round" />
      <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" strokeLinejoin="round" />
    </svg>
  ),
  table: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M8 21V3m8 18V3M3 8h18M3 16h18" strokeLinecap="round" />
    </svg>
  ),
  scorecard: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" />
    </svg>
  ),
};

function initialNotifyPreference(): boolean {
  try {
    return localStorage.getItem(NOTIFY_KEY) === "1";
  } catch {
    return false;
  }
}

export function MatchPage() {
  const { id = "demo" } = useParams();
  const navigate = useNavigate();
  const { user, token, ready } = useAuth();
  const { view, retry, addPrediction, dismissResult } = useMatch(id, token, user?.id ?? null);

  const [activeTab, setActiveTab] = useState("live");
  const [unreadChat, setUnreadChat] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [simulating, setSimulating] = useState<number | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  const notificationsSupported = typeof window !== "undefined" && "Notification" in window;
  const [notify, setNotify] = useState(initialNotifyPreference);
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    notificationsSupported ? Notification.permission : "denied",
  );

  const chatCountRef = useRef(0);
  const lastBallSeqRef = useRef<number | null>(null);

  // Unread chat badge while another tab is open.
  useEffect(() => {
    const previous = chatCountRef.current;
    chatCountRef.current = view.chat.length;
    if (view.chat.length > previous && activeTab !== "chat") {
      setUnreadChat((count) => count + (view.chat.length - previous));
    }
  }, [view.chat.length, activeTab]);

  useEffect(() => {
    if (activeTab === "chat") setUnreadChat(0);
  }, [activeTab]);

  // Screen-reader announcement for every new ball.
  useEffect(() => {
    const ball = view.latestBall;
    if (!ball || ball.seq === lastBallSeqRef.current) return;
    lastBallSeqRef.current = ball.seq;
    setAnnouncement(ballAnnouncement(ball));
  }, [view.latestBall]);

  useEffect(() => {
    const ball = view.latestBall;
    if (ball?.commentary) {
      setAnnouncement((current) => (current.endsWith(ball.commentary!) ? current : `${current} ${ball.commentary}`));
    }
  }, [view.latestBall]);

  // Wicket push notifications (when enabled and permitted).
  useEffect(() => {
    const ball = view.latestBall;
    if (!ball || !ball.wicket || !notify || !notificationsSupported || Notification.permission !== "granted") return;
    if (ball.seq === lastBallSeqRef.current && announcement.startsWith("Wicket")) {
      // handled below with a dedicated ref guard
    }
  }, [view.latestBall, notify, notificationsSupported, announcement]);

  const notifiedSeqRef = useRef<number | null>(null);
  useEffect(() => {
    const ball = view.latestBall;
    if (!ball || !ball.wicket || !notify || !notificationsSupported) return;
    if (Notification.permission !== "granted") return;
    if (notifiedSeqRef.current === ball.seq) return;
    notifiedSeqRef.current = ball.seq;
    const team = view.state?.innings?.battingTeam ?? "Batting side";
    try {
      new Notification(`Wicket! ${ball.dismissed ?? ball.batter}`, {
        body: `${ball.dismissed ?? ball.batter} ${ball.wicketType ?? "out"} b ${ball.bowler} · ${team} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`,
        icon: "/icon.svg",
        tag: `krikbuzz-wicket-${ball.seq}`,
      });
    } catch {
      // Some browsers require a service-worker notification; ignore failures.
    }
  }, [view.latestBall, view.state, notify, notificationsSupported]);

  // Auto-dismiss the "your prediction scored" toast.
  useEffect(() => {
    if (!view.myResult) return;
    const timer = setTimeout(dismissResult, 7000);
    return () => clearTimeout(timer);
  }, [view.myResult, dismissResult]);

  const toggleNotifications = useCallback(async () => {
    if (!notificationsSupported) return;
    if (Notification.permission !== "granted") {
      try {
        const result = await Notification.requestPermission();
        setPermission(result);
        if (result === "granted") {
          setNotify(true);
          try {
            localStorage.setItem(NOTIFY_KEY, "1");
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
      return;
    }
    const next = !notify;
    setNotify(next);
    try {
      localStorage.setItem(NOTIFY_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }, [notificationsSupported, notify]);

  const simulate = useCallback(
    async (count: number) => {
      if (!token) return;
      setSimulating(count);
      setSimError(null);
      try {
        await api.simulate(id, token, count);
      } catch (error) {
        setSimError(error instanceof ApiError ? error.message : "Simulation failed.");
      } finally {
        setSimulating(null);
      }
    },
    [id, token],
  );

  const state = view.state;
  const tabs = useMemo<TabItem[]>(
    () => [
      { id: "live", label: "Live", icon: ICONS.live },
      { id: "predict", label: "Predict", icon: ICONS.predict },
      { id: "chat", label: "Chat", icon: ICONS.chat, badge: unreadChat > 0 ? unreadChat : null },
      { id: "ask", label: "Ask AI", icon: ICONS.ask },
      { id: "table", label: "Table", icon: ICONS.table },
      { id: "scorecard", label: "Scorecard", icon: ICONS.scorecard },
    ],
    [unreadChat],
  );

  const goSignIn = useCallback(() => {
    navigate(`/login?next=${encodeURIComponent(`/match/${id}`)}`);
  }, [id, navigate]);

  if (!state) {
    if (view.loading) {
      return (
        <main id="main" className="page" tabIndex={-1} aria-busy="true">
          <div className="skeleton skeleton--score" />
          <div className="skeleton skeleton--tabs" />
          <div className="skeleton skeleton--card" />
          <p className="sr-only" role="status">Loading the live match…</p>
        </main>
      );
    }
    return (
      <main id="main" className="page" tabIndex={-1}>
        <section className="state-card" role="alert">
          <div className="state-card__icon" aria-hidden="true">📡</div>
          <h1>We couldn&apos;t load this match</h1>
          <p className="muted">{view.error ?? "The match could not be found."}</p>
          <div className="state-card__actions">
            <button type="button" className="btn btn--primary" onClick={retry}>
              Try again
            </button>
            <Link className="btn btn--ghost" to="/match/demo">
              Go to the demo match
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const status = view.offline && view.status === "offline" ? "offline" : view.status;
  const showOfflineBanner = view.offline || status === "offline" || status === "reconnecting";

  return (
    <main id="main" className="page" tabIndex={-1}>
      {/* Announcements for screen readers */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {showOfflineBanner ? (
        <div className="banner banner--warn" role="status">
          <span aria-hidden="true">{status === "reconnecting" ? "🔄" : "📴"}</span>
          <div className="banner__body">
            {status === "reconnecting"
              ? "Connection lost — reconnecting and catching up on missed balls…"
              : "You're offline — showing the last scorecard saved on this device."}
          </div>
          {view.offline ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={retry}>
              Retry now
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={`conn conn--${status}`} aria-hidden="true">
        <span className="conn__dot" />
        {STATUS_TEXT[status]}
      </div>

      <Scoreboard state={state} balls={view.balls} offline={view.offline} savedAt={view.savedAt} />

      <div className="toolbar">
        <div className="toolbar__group">
          {notificationsSupported ? (
            <button
              type="button"
              className={`btn btn--ghost btn--sm${notify && permission === "granted" ? " btn--on" : ""}`}
              onClick={() => void toggleNotifications()}
              aria-pressed={notify && permission === "granted"}
              disabled={permission === "denied"}
              title={permission === "denied" ? "Notifications are blocked in your browser settings" : undefined}
            >
              <span aria-hidden="true">🔔</span>{" "}
              {permission === "denied"
                ? "Notifications blocked"
                : notify && permission === "granted"
                  ? "Wicket alerts on"
                  : "Wicket alerts"}
            </button>
          ) : null}
          <Link className="btn btn--ghost btn--sm" to="/match/demo" onClick={() => setActiveTab("live")}>
            <span aria-hidden="true">🏏</span> Match centre
          </Link>
        </div>
        {user?.role === "admin" ? (
          <div className="toolbar__group toolbar__admin" aria-label="Admin controls">
            <span className="badge badge--admin">Admin</span>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void simulate(1)}
              disabled={simulating !== null && token !== null}
            >
              {simulating === 1 ? "Bowling…" : "Simulate 1 ball"}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void simulate(6)}
              disabled={simulating !== null && token !== null}
            >
              {simulating === 6 ? "Bowling…" : "Simulate 6 balls"}
            </button>
            {simError ? (
              <span className="form-error" role="alert">
                {simError}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <Tabs items={tabs} active={activeTab} onChange={setActiveTab} label="Match sections" idPrefix="match" />

      <div
        className="tab-panel"
        role="tabpanel"
        id={`match-panel-${activeTab}`}
        aria-labelledby={`match-tab-${activeTab}`}
        tabIndex={0}
      >
        {activeTab === "live" ? (
          <section className="card" aria-label="Live ball-by-ball feed">
            <header className="card__head">
              <div>
                <h2 className="card__title">Live feed</h2>
                <p className="muted muted--sm">Newest first · each ball is followed by grounded AI commentary.</p>
              </div>
              <span className="badge badge--ghost">Innings {state.currentInnings}</span>
            </header>
            <BallFeed balls={view.balls} innings={state.innings?.innings ?? null} />
          </section>
        ) : null}

        {activeTab === "predict" ? (
          <PredictPanel
            matchId={id}
            state={state}
            myPredictions={view.myPredictions}
            token={token}
            user={user}
            onPredicted={addPrediction}
            onSignInRequired={goSignIn}
          />
        ) : null}

        {activeTab === "chat" ? (
          <ChatPanel matchId={id} token={token} user={user} messages={view.chat} />
        ) : null}

        {activeTab === "ask" ? <AskPanel matchId={id} state={state} /> : null}

        {activeTab === "table" ? (
          <LeaderboardPanel entries={view.leaderboard} currentUserId={user?.id ?? null} />
        ) : null}

        {activeTab === "scorecard" ? (
          <ScorecardPanel scorecard={view.scorecard} state={state} summaries={view.summaries} />
        ) : null}
      </div>

      {view.myResult ? (
        <div className="toast" role="status" aria-live="polite">
          <div className="toast__icon" aria-hidden="true">
            {view.myResult.points === 10 ? "🎯" : view.myResult.points > 0 ? "👍" : "💪"}
          </div>
          <div className="toast__body">
            <p className="toast__title">
              {view.myResult.points === 10
                ? "Exact call! +10 points"
                : view.myResult.points > 0
                  ? "Adjacent bucket! +3 points"
                  : "No points this time"}
            </p>
            <p className="toast__text">
              Over {view.myResult.over} went for {view.myResult.runs} run{view.myResult.runs === 1 ? "" : "s"} — bucket{" "}
              {view.myResult.bucket}.
            </p>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={dismissResult} aria-label="Dismiss result">
            ✕
          </button>
        </div>
      ) : null}

      {!ready ? <p className="sr-only">Checking your session…</p> : null}
    </main>
  );
}
