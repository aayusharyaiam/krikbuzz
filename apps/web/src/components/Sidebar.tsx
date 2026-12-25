import type { Ball, ChatMessage, InningsCard, LeaderboardEntry, MatchState } from "@krikbuzz/shared";
import { howOut } from "../lib/format";

interface SidebarProps {
  state: MatchState;
  balls: Ball[];
  scorecard: InningsCard[];
  leaderboard: LeaderboardEntry[];
  chat: ChatMessage[];
  onOpen: (tab: string) => void;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Figures worked out from the balls on this device; a row is left out when they do not reach back far enough. */
function keyStats(state: MatchState, balls: Ball[], scorecard: InningsCard[]): [string, string][] {
  const innings = balls.filter((ball) => ball.cycle === state.cycle && ball.innings === state.currentInnings);
  const lastWicket = innings.filter((ball) => ball.wicket).at(-1);
  const complete = innings[0]?.score.legalBalls !== undefined && innings[0].score.legalBalls <= 1;
  const rows: [string, string][] = [];

  if (innings.length > 0 && (lastWicket || (state.score.wickets === 0 && complete))) {
    const since = innings.filter((ball) => ball.seq > (lastWicket?.seq ?? 0));
    const runs = since.reduce((sum, ball) => sum + ball.totalRuns, 0);
    rows.push(["Partnership", `${runs} (${since.filter((ball) => ball.legal).length})`]);
  }
  if (lastWicket) {
    const card = scorecard.find((item) => item.innings === state.currentInnings);
    const out = card?.batting.find((row) => row.name === lastWicket.dismissed);
    if (out) {
      rows.push([
        "Last wicket",
        `${out.name} ${howOut(out.dismissal ?? "")} ${out.runs} (${out.balls}), at ${lastWicket.score.runs}/${lastWicket.score.wickets}`,
      ]);
    }
  }
  const legal = innings.filter((ball) => ball.legal);
  if (legal.length >= 30) {
    const span = innings.filter((ball) => ball.seq >= legal.at(-30)!.seq);
    const runs = span.reduce((sum, ball) => sum + ball.totalRuns, 0);
    rows.push(["Last 5 overs", `${plural(runs, "run")}, ${plural(span.filter((ball) => ball.wicket).length, "wicket")}`]);
  }
  if (state.innings?.target) rows.push(["Target", String(state.innings.target)]);
  return rows;
}

export function Sidebar({ state, balls, scorecard, leaderboard, chat, onOpen }: SidebarProps) {
  const stats = keyStats(state, balls, scorecard);
  return (
    <aside className="side" aria-label="Match at a glance">
      {stats.length > 0 ? (
        <section className="box">
          <h2 className="box__title">Key stats</h2>
          <dl className="stats">
            {stats.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <section className="box">
        <h2 className="box__title">Prediction leaders</h2>
        {leaderboard.length === 0 ? (
          <p className="box__empty">No overs scored yet.</p>
        ) : (
          <ol className="leaders">
            {leaderboard.slice(0, 5).map((entry) => (
              <li key={entry.userId}>
                <span>{entry.rank}</span>
                <span className="leaders__name">{entry.name}</span>
                <b>{entry.points}</b>
              </li>
            ))}
          </ol>
        )}
        <button type="button" className="box__link" onClick={() => onOpen("predict")}>
          Predict the next over
        </button>
      </section>

      <section className="box side__chat">
        <h2 className="box__title">Fan chat</h2>
        {chat.length === 0 ? (
          <p className="box__empty">Nobody has said anything yet.</p>
        ) : (
          <ul className="chat-peek">
            {chat.slice(-4).map((message) => (
              <li key={message.id}>
                <b>{message.name}</b> {message.text}
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="box__link" onClick={() => onOpen("chat")}>
          Join the chat
        </button>
      </section>
    </aside>
  );
}
