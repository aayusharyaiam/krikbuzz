import { Fragment, useEffect, useState } from "react";
import { ballLabel, type Ball, type InningsState } from "@krikbuzz/shared";
import { shortTeam } from "../lib/format";
import { ballClass } from "./Scoreboard";

const PAGE_SIZE = 18;

interface BallFeedProps {
  balls: Ball[];
  innings: InningsState | null;
}

/** The part commentators would raise their voice for; everything else stays plain. */
function outcome(ball: Ball): { text: string; big: boolean } {
  if (ball.wicket) return { text: `OUT, ${ball.wicketType ?? "dismissed"}`, big: true };
  if (ball.extraType === "wide") return { text: "wide", big: false };
  if (ball.extraType === "noball") return { text: ball.runs > 0 ? `no ball, ${ball.runs} off the bat` : "no ball", big: false };
  if (ball.runs === 6) return { text: "SIX", big: true };
  if (ball.runs === 4) return { text: "FOUR", big: true };
  if (ball.runs === 0) return { text: "no run", big: false };
  return { text: `${ball.runs} run${ball.runs === 1 ? "" : "s"}`, big: false };
}

function OverSummary({ balls, team }: { balls: Ball[]; team: string }) {
  const last = balls.at(-1)!;
  const runs = balls.reduce((sum, ball) => sum + ball.totalRuns, 0);
  return (
    <li className="over-end">
      <span className="over-end__over">Over {last.over}</span>
      <span className="over-end__balls" aria-hidden="true">
        {balls.map((ball) => (
          <span key={ball.seq} className={ballClass(ball)}>
            {ballLabel(ball)}
          </span>
        ))}
      </span>
      <span className="over-end__runs">
        {runs} run{runs === 1 ? "" : "s"}
      </span>
      <span className="over-end__score">
        {shortTeam(team)} {last.score.runs}/{last.score.wickets}
      </span>
    </li>
  );
}

export function BallFeed({ balls, innings }: BallFeedProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => setLimit(PAGE_SIZE), [innings?.innings]);

  const all = innings ? balls.filter((ball) => ball.innings === innings.innings) : [];
  if (!innings || all.length === 0) {
    return <p className="empty">Play is about to start. Commentary will appear here ball by ball.</p>;
  }

  const newestFirst = [...all].reverse();
  const shown = newestFirst.slice(0, limit);
  const remaining = newestFirst.length - shown.length;

  return (
    <>
      <ol className="feed" aria-label="Ball-by-ball commentary">
        {shown.map((ball) => {
          const over = all.filter((item) => item.over === ball.over);
          const ended = ball.legal && ball.ballInOver === 6;
          // Our copy of the oldest over can start midway; do not total half of it.
          const whole = over[0]!.seq !== all[0]!.seq || over[0]!.ballInOver <= 1;
          const { text, big } = outcome(ball);
          return (
            <Fragment key={ball.seq}>
              {ended && whole ? <OverSummary balls={over} team={innings.battingTeam} /> : null}
              <li className="ball">
                <span className="ball__no">
                  {ball.over - 1}.{ball.legal ? ball.ballInOver : ball.ballInOver + 1}
                </span>
                <span className={ballClass(ball)} aria-hidden="true">
                  {ballLabel(ball)}
                </span>
                <div className="ball__text">
                  <p>
                    {ball.bowler} to {ball.batter}, {big ? <strong>{text}</strong> : text}
                  </p>
                  {ball.commentary ? (
                    <p className="ball__commentary">
                      {ball.commentary}
                      {ball.commentarySource === "ai" ? (
                        <span className="ai-tag" title="Written by AI from this ball's data">
                          AI
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {remaining > 0 ? (
        <button type="button" className="more" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
          Load older commentary
        </button>
      ) : null}
    </>
  );
}
