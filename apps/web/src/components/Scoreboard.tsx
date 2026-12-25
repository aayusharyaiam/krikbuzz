import { ballLabel, type Ball, type MatchState } from "@krikbuzz/shared";
import { chaseText, formatDecimal } from "../lib/format";
import type { ConnectionStatus } from "../lib/ws";

interface ScoreboardProps {
  state: MatchState;
  balls: Ball[];
  offline: boolean;
  savedAt: string | null;
  connection?: ConnectionStatus;
  /** Collapse secondary detail while another tab is in view so panel content stays near the top. */
  compact?: boolean;
}

const CONNECTION_TEXT: Record<ConnectionStatus, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
  closed: "Disconnected",
};

function chipClass(ball: Ball): string {
  if (ball.wicket) return "chip chip--wicket";
  if (ball.extraType) return "chip chip--extra";
  if (ball.totalRuns >= 6) return "chip chip--six";
  if (ball.totalRuns === 4) return "chip chip--four";
  if (ball.totalRuns === 0) return "chip chip--dot";
  return "chip chip--runs";
}

export function Scoreboard({ state, balls, offline, savedAt, connection, compact = false }: ScoreboardProps) {
  const innings = state.innings;
  const score = state.score;
  const chase = chaseText(state);
  const isLive = state.status === "live";

  // Chips for the over in progress, or the last completed over if we're between overs.
  const inningsBalls = innings
    ? balls.filter((ball) => ball.cycle === state.cycle && ball.innings === innings.innings)
    : [];
  const currentOverBalls = inningsBalls.filter((ball) => ball.over === state.currentOver);
  const latestOver = inningsBalls.length > 0 ? inningsBalls[inningsBalls.length - 1]!.over : null;
  const showingCurrent = currentOverBalls.length > 0;
  const overBalls = showingCurrent
    ? currentOverBalls
    : inningsBalls.filter((ball) => ball.over === latestOver);
  const chipOver = showingCurrent ? state.currentOver : latestOver;

  if (!innings) {
    return (
      <section className="scoreboard scoreboard--empty" aria-label="Scoreboard">
        <p className="eyebrow">{state.name}</p>
        <p className="muted">Preparing the next innings…</p>
      </section>
    );
  }

  const inningsLabel =
    innings.innings === 1 ? "1st innings" : `2nd innings · chasing ${innings.target ?? "—"}`;

  return (
    <section className={`scoreboard${compact ? " scoreboard--compact" : ""}`} aria-label="Live scoreboard">
      <div className="scoreboard__top">
        <div>
          <p className="eyebrow">{state.name}</p>
          <p className="scoreboard__venue">{state.venue}</p>
        </div>
        <div className="scoreboard__badges">
          {isLive ? (
            <span className="badge badge--live">
              <span className="pulse" aria-hidden="true" /> LIVE
            </span>
          ) : (
            <span className="badge badge--done">MATCH COMPLETE</span>
          )}
          {connection && connection !== "live" ? (
            <span className={`conn conn--${connection}`} role="status">
              <span className="conn__dot" aria-hidden="true" />
              {CONNECTION_TEXT[connection]}
            </span>
          ) : null}
          <span className="badge badge--ghost">Loop {state.cycle}</span>
        </div>
      </div>

      <div className="scoreboard__main">
        <div className="scoreboard__team">
          <p className="scoreboard__team-name">
            {innings.battingTeam} <span className="scoreboard__innings">{inningsLabel}</span>
          </p>
          <p className="scoreboard__score" aria-label={`${innings.battingTeam} ${score.runs} for ${score.wickets} after ${score.overs} overs`}>
            <span className="scoreboard__runs">{score.runs}</span>
            <span className="scoreboard__wickets">/{score.wickets}</span>
          </p>
          <p className="scoreboard__overs">
            <span className="scoreboard__pill">
              <strong>{score.overs}</strong> ov
            </span>
            <span className="scoreboard__pill">
              CRR <strong>{formatDecimal(score.runRate)}</strong>
            </span>
          </p>
        </div>

        <div className="scoreboard__side">
          {innings.target !== null ? (
            <div className="stat stat--target">
              <span className="stat__label">Target</span>
              <span className="stat__value">{innings.target}</span>
            </div>
          ) : (
            <div className="stat stat--target">
              <span className="stat__label">Format</span>
              <span className="stat__value">{state.formatOvers} overs</span>
            </div>
          )}
          <div className="stat">
            <span className="stat__label">Bowling</span>
            <span className="stat__value stat__value--sm">{innings.bowlingTeam}</span>
          </div>
          {state.batting.striker ? (
            <div className="stat stat--wide">
              <span className="stat__label">At the crease</span>
              <span className="stat__value stat__value--sm">
                {state.batting.striker}
                {state.batting.nonStriker ? ` & ${state.batting.nonStriker}` : ""}
              </span>
            </div>
          ) : null}
          {state.batting.bowler ? (
            <div className="stat stat--wide">
              <span className="stat__label">Bowling now</span>
              <span className="stat__value stat__value--sm">{state.batting.bowler}</span>
            </div>
          ) : null}
        </div>
      </div>

      {chase ? <p className="scoreboard__chase">{chase}</p> : null}
      {state.result ? (
        <p className="scoreboard__result" role="status">
          🏆 {state.result}
          <span className="scoreboard__result-note"> The next demo match starts with the next ball.</span>
        </p>
      ) : state.previousResult && !compact ? (
        <p className="scoreboard__previous">Last match: {state.previousResult}</p>
      ) : null}

      <div className="scoreboard__over">
        <span className="scoreboard__over-label">
          {chipOver === null
            ? "This over"
            : `${showingCurrent ? "This over" : "Last over"} · Ov ${chipOver}`}
        </span>
        <div className="chips" aria-label={chipOver === null ? "No balls bowled yet" : `Deliveries in over ${chipOver}`}>
          {overBalls.length === 0 ? (
            <span className="muted muted--sm">Waiting for the first ball…</span>
          ) : (
            overBalls.map((ball) => (
              <span key={ball.seq} className={chipClass(ball)} title={`${ball.batter} vs ${ball.bowler}`}>
                {ballLabel(ball)}
              </span>
            ))
          )}
        </div>
      </div>

      {offline ? (
        <p className="scoreboard__offline">
          Showing the last scorecard saved on this device
          {savedAt ? ` (${new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}.
        </p>
      ) : null}
    </section>
  );
}
