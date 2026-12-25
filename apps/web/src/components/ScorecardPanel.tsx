import { useState } from "react";
import { formatOvers, type InningsCard, type InningsSummary, type MatchState } from "@krikbuzz/shared";
import { formatDecimal, howOut } from "../lib/format";

interface ScorecardPanelProps {
  scorecard: InningsCard[];
  state: MatchState;
  summaries: InningsSummary[];
}

export function ScorecardPanel({ scorecard, state, summaries }: ScorecardPanelProps) {
  // Follow the live innings until the fan picks one.
  const [picked, setPicked] = useState<number | null>(null);
  const shown = picked ?? state.currentInnings;
  const card = scorecard.find((item) => item.innings === shown);
  const batting = card?.batting ?? [];
  const bowling = card?.bowling ?? [];
  const total = bowling.reduce((sum, row) => sum + row.runs, 0);
  const extras = total - batting.reduce((sum, row) => sum + row.runs, 0);
  const wickets = batting.filter((row) => row.dismissal).length;
  const overs = formatOvers(bowling.reduce((sum, row) => sum + row.legalBalls, 0));

  return (
    <div className="panel-stack">
      <section className="box" aria-label="Scorecard">
        <div className="innings-tabs" role="group" aria-label="Choose innings">
          {scorecard.map((item) => (
            <button
              key={item.innings}
              type="button"
              aria-pressed={item.innings === shown}
              onClick={() => setPicked(item.innings === state.currentInnings ? null : item.innings)}
            >
              {item.battingTeam} innings
            </button>
          ))}
          <span className="innings-tabs__total">
            {total}/{wickets} ({overs})
          </span>
        </div>

        {batting.length === 0 ? (
          <p className="empty">This innings has not started yet.</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Batting card, scrollable">
            <table className="table">
              <caption className="sr-only">Batting card for this innings</caption>
              <thead>
                <tr>
                  <th scope="col">Batter</th>
                  <th scope="col" className="num">R</th>
                  <th scope="col" className="num">B</th>
                  <th scope="col" className="num">4s</th>
                  <th scope="col" className="num">6s</th>
                  <th scope="col" className="num">SR</th>
                </tr>
              </thead>
              <tbody>
                {batting.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">
                      {row.name}
                      <span className="dismissal">{row.dismissal ? howOut(row.dismissal) : "not out"}</span>
                    </th>
                    <td className="num"><strong>{row.runs}</strong></td>
                    <td className="num">{row.balls}</td>
                    <td className="num">{row.fours}</td>
                    <td className="num">{row.sixes}</td>
                    <td className="num">{row.balls > 0 ? formatDecimal((row.runs / row.balls) * 100) : "0.00"}</td>
                  </tr>
                ))}
                <tr className="table__sum">
                  <th scope="row">Extras</th>
                  <td className="num">{extras}</td>
                  <td colSpan={4} />
                </tr>
                <tr className="table__sum">
                  <th scope="row">Total</th>
                  <td className="num"><strong>{total}</strong></td>
                  <td colSpan={4} className="num">{wickets} wkts, {overs} ov</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {bowling.length === 0 ? null : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Bowling card, scrollable">
            <table className="table">
              <caption className="sr-only">Bowling card for this innings</caption>
              <thead>
                <tr>
                  <th scope="col">Bowler</th>
                  <th scope="col" className="num">O</th>
                  <th scope="col" className="num">R</th>
                  <th scope="col" className="num">W</th>
                  <th scope="col" className="num">Econ</th>
                </tr>
              </thead>
              <tbody>
                {bowling.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">{row.name}</th>
                    <td className="num">{formatOvers(row.legalBalls)}</td>
                    <td className="num">{row.runs}</td>
                    <td className="num"><strong>{row.wickets}</strong></td>
                    <td className="num">{row.legalBalls > 0 ? formatDecimal((row.runs * 6) / row.legalBalls) : "0.00"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {summaries.length > 0 ? (
        <section className="box" aria-label="Innings reports">
          <h2 className="box__title">Innings reports</h2>
          {[...summaries].reverse().map((summary) => (
            <article key={summary.id} className="report">
              <h3>
                {summary.cycle === state.cycle ? "This match" : "Previous match"},{" "}
                {summary.innings === 1 ? "first" : "second"} innings
              </h3>
              <p>{summary.summary}</p>
              <ul>
                {summary.highlights.map((highlight, index) => (
                  <li key={index}>{highlight}</li>
                ))}
              </ul>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}
