import { ballLabel, formatOvers, type Ball, type InningsCard, type MatchState } from "@krikbuzz/shared";
import { chaseOf, formatDecimal, shortTeam } from "../lib/format";
import type { ConnectionStatus } from "../lib/ws";

interface ScoreboardProps {
  state: MatchState;
  balls: Ball[];
  scorecard: InningsCard[];
  connection: ConnectionStatus;
  savedAt: string | null;
  /** Other tabs keep the score but drop the players and recent balls on phones. */
  compact?: boolean;
}

export function ballClass(ball: Ball): string {
  if (ball.wicket) return "b b--w";
  if (ball.extraType) return "b b--x";
  if (ball.runs === 6) return "b b--6";
  if (ball.runs === 4) return "b b--4";
  return "b";
}

/** Totals of an innings that is no longer live, from its bowling card. */
function totalOf(card: InningsCard): string {
  const runs = card.bowling.reduce((sum, row) => sum + row.runs, 0);
  const wickets = card.batting.filter((row) => row.dismissal).length;
  const legalBalls = card.bowling.reduce((sum, row) => sum + row.legalBalls, 0);
  return `${runs}/${wickets} (${formatOvers(legalBalls)})`;
}

export function Scoreboard({ state, balls, scorecard, connection, savedAt, compact = false }: ScoreboardProps) {
  const { innings, score, batting } = state;
  const current = scorecard.find((card) => card.innings === state.currentInnings);
  const earlier = scorecard.filter((card) => card.innings < state.currentInnings);
  const team = innings?.battingTeam ?? (state.currentInnings === 1 ? state.teamA : state.teamB);
  const chase = chaseOf(state);
  const recent = balls.filter((ball) => ball.cycle === state.cycle && ball.innings === state.currentInnings).slice(-14);
  const batters = [batting.striker, batting.nonStriker].filter((name) => name !== null);
  const bowler = current?.bowling.find((row) => row.name === batting.bowler);
  const stale = connection !== "live" && connection !== "connecting";

  return (
    <section className={`score${compact ? " score--compact" : ""}`} aria-label="Live scoreboard">
      <h1 className="score__title">
        {state.teamA} vs {state.teamB}, T20 <span>Match {state.cycle}</span>
      </h1>
      <p className="score__venue">{state.venue}</p>

      {earlier.map((card) => (
        <p key={card.innings} className="score__earlier">
          <abbr title={card.battingTeam}>{shortTeam(card.battingTeam)}</abbr> {totalOf(card)}
        </p>
      ))}
      <div className="score__line">
        <p
          className="score__now scoreboard__score"
          aria-label={`${team} ${score.runs} for ${score.wickets} after ${score.overs} overs`}
        >
          <abbr title={team}>{shortTeam(team)}</abbr> {score.runs}/{score.wickets} <span>({score.overs})</span>
        </p>
        <p className="score__rates">
          CRR <b>{formatDecimal(score.runRate)}</b>
          {chase ? (
            <>
              {" "}
              REQ <b>{chase.rate}</b>
            </>
          ) : null}
        </p>
        {stale ? <span className="score__stale">Not live</span> : <span className="score__live">Live</span>}
      </div>

      {state.result ? (
        <p className="score__status">{state.result}</p>
      ) : chase ? (
        <p className="score__status">
          {team} need {chase.need} run{chase.need === 1 ? "" : "s"} in {chase.balls} ball{chase.balls === 1 ? "" : "s"}
        </p>
      ) : state.previousResult ? (
        <p className="score__note">Previous match: {state.previousResult}</p>
      ) : null}
      {stale && savedAt ? (
        <p className="score__note">
          Last updated {new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </p>
      ) : null}

      <div className="score__detail">
        {batters.length > 0 ? (
          <table className="mini">
            <caption className="sr-only">Batters at the crease</caption>
            <thead>
              <tr>
                <th scope="col">Batter</th>
                <th scope="col">R</th>
                <th scope="col">B</th>
                <th scope="col">4s</th>
                <th scope="col">6s</th>
                <th scope="col">SR</th>
              </tr>
            </thead>
            <tbody>
              {batters.map((name) => {
                const row = current?.batting.find((item) => item.name === name);
                return (
                  <tr key={name}>
                    <th scope="row">
                      {name}
                      {name === batting.striker ? <span title="On strike"> *</span> : null}
                    </th>
                    <td>
                      <b>{row?.runs ?? 0}</b>
                    </td>
                    <td>{row?.balls ?? 0}</td>
                    <td>{row?.fours ?? 0}</td>
                    <td>{row?.sixes ?? 0}</td>
                    <td>{formatDecimal(row && row.balls > 0 ? (row.runs * 100) / row.balls : 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
        {batting.bowler ? (
          <table className="mini">
            <caption className="sr-only">Current bowler</caption>
            <thead>
              <tr>
                <th scope="col">Bowler</th>
                <th scope="col">O</th>
                <th scope="col">R</th>
                <th scope="col">W</th>
                <th scope="col">Econ</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">{batting.bowler}</th>
                <td>{formatOvers(bowler?.legalBalls ?? 0)}</td>
                <td>{bowler?.runs ?? 0}</td>
                <td>
                  <b>{bowler?.wickets ?? 0}</b>
                </td>
                <td>{formatDecimal(bowler && bowler.legalBalls > 0 ? (bowler.runs * 6) / bowler.legalBalls : 0)}</td>
              </tr>
            </tbody>
          </table>
        ) : null}
        {recent.length > 0 ? (
          <div className="recent">
            <span className="recent__label">Recent</span>
            <ol aria-label="Recent balls, oldest first">
              {recent.map((ball, index) => (
                <li key={ball.seq} className={index > 0 && recent[index - 1]!.over !== ball.over ? "recent__new-over" : undefined}>
                  <span className={ballClass(ball)}>{ballLabel(ball)}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </section>
  );
}
