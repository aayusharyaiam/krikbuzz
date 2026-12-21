import { ballLabel, type Ball } from "@krikbuzz/shared";

interface BallFeedProps {
  balls: Ball[];
  innings: number | null;
}

function deliverySummary(ball: Ball): string {
  if (ball.wicket) {
    return `${ball.dismissed ?? ball.batter} ${ball.wicketType ?? "out"} · bowler ${ball.bowler}`;
  }
  if (ball.extraType === "wide") {
    return `Wide from ${ball.bowler}${ball.totalRuns > 1 ? ` (+${ball.totalRuns - 1} run${ball.totalRuns > 2 ? "s" : ""})` : ""}`;
  }
  if (ball.extraType === "noball") {
    return `No ball from ${ball.bowler}${ball.runs > 0 ? `, ${ball.runs} off the bat` : ""}`;
  }
  return `${ball.batter} off ${ball.bowler}`;
}

function labelClass(ball: Ball): string {
  if (ball.wicket) return "ball__label ball__label--wicket";
  if (ball.extraType) return "ball__label ball__label--extra";
  if (ball.totalRuns >= 6) return "ball__label ball__label--six";
  if (ball.totalRuns === 4) return "ball__label ball__label--four";
  return "ball__label";
}

export function BallFeed({ balls, innings }: BallFeedProps) {
  const visible = innings === null ? [] : balls.filter((ball) => ball.innings === innings);
  const newestFirst = [...visible].reverse();

  if (newestFirst.length === 0) {
    return (
      <div className="empty">
        <div className="empty__icon" aria-hidden="true">🏏</div>
        <p className="empty__title">Waiting for the first ball</p>
        <p className="muted">Deliveries land here the moment they are bowled, with AI commentary right behind.</p>
      </div>
    );
  }

  return (
    <ol className="feed" aria-label="Ball-by-ball feed">
      {newestFirst.map((ball, index) => (
        <li key={ball.seq} className={`ball${ball.wicket ? " ball--wicket" : ""}${index === 0 ? " ball--latest" : ""}`}>
          <div className={labelClass(ball)} aria-hidden="true">
            {ballLabel(ball)}
          </div>
          <div className="ball__body">
            <p className="ball__meta">
              <span className="ball__over">
                {ball.extraType ? `Ov ${ball.over}` : `Ov ${ball.over}.${ball.ballInOver}`}
              </span>
              <span className="ball__summary">{deliverySummary(ball)}</span>
              {ball.wicket ? <span className="sr-only">Wicket</span> : null}
            </p>
            {ball.commentary ? (
              <p className="ball__commentary">
                <span className="ai-tag" aria-hidden="true">AI</span>
                {ball.commentary}
              </p>
            ) : (
              <p className="ball__commentary ball__commentary--pending">Commentary on its way…</p>
            )}
          </div>
          <div className="ball__score" aria-label={`Score ${ball.score.runs} for ${ball.score.wickets}`}>
            <strong>
              {ball.score.runs}/{ball.score.wickets}
            </strong>
            <span>{ball.score.overs} ov</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
