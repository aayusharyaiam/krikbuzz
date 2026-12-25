import { useState } from "react";
import { formatOvers, type InningsCard, type InningsSummary, type MatchState } from "@krikbuzz/shared";
import { formatDecimal } from "../lib/format";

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
  const innings = state.innings?.innings === shown ? state.innings : null;
  const batting = card?.batting ?? [];
  const bowling = card?.bowling ?? [];

  return (
    <div className="panel-stack">
      <section className="card" aria-label="Scorecard">
        <header className="card__head">
          <div>
            <h2 className="card__title">
              Scorecard {card ? <span className="muted muted--sm">· {card.battingTeam} innings</span> : null}
            </h2>
            <p className="muted muted--sm">
              Updates with every ball. Tables scroll sideways on small screens.
            </p>
          </div>
          {innings ? (
            <span className="badge badge--ghost">
              {innings.runs}/{innings.wickets} · {innings.overs} ov
            </span>
          ) : null}
        </header>

        {scorecard.length > 1 ? (
          <div className="suggestions" role="group" aria-label="Choose innings">
            {scorecard.map((item) => (
              <button
                key={item.innings}
                type="button"
                className="chip-btn"
                aria-pressed={item.innings === shown}
                onClick={() => setPicked(item.innings === state.currentInnings ? null : item.innings)}
              >
                {item.battingTeam}
              </button>
            ))}
          </div>
        ) : null}

        <h3 className="subhead">Batting</h3>
        {batting.length === 0 ? (
          <p className="muted">No balls faced yet in this innings.</p>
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
                      <span className="dismissal">{row.dismissal ?? "not out"}</span>
                    </th>
                    <td className="num"><strong>{row.runs}</strong></td>
                    <td className="num">{row.balls}</td>
                    <td className="num">{row.fours}</td>
                    <td className="num">{row.sixes}</td>
                    <td className="num">{row.balls > 0 ? formatDecimal((row.runs / row.balls) * 100) : "0.00"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <h3 className="subhead">Bowling</h3>
        {bowling.length === 0 ? (
          <p className="muted">No deliveries bowled yet in this innings.</p>
        ) : (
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

      <section className="card" aria-label="AI innings summaries">
        <header className="card__head">
          <h2 className="card__title">AI innings summaries</h2>
          <span className="badge badge--ai">3 highlights</span>
        </header>
        {summaries.length === 0 ? (
          <div className="empty empty--compact">
            <div className="empty__icon" aria-hidden="true">📝</div>
            <p className="empty__title">No innings finished yet</p>
            <p className="muted">
              When an innings ends, Krikbuzz writes a short summary and three verified highlights from the scorecard.
            </p>
          </div>
        ) : (
          <div className="summaries">
            {[...summaries].reverse().map((summary) => (
              <article key={summary.id} className="summary">
                <h3 className="subhead">
                  {summary.cycle === state.cycle ? "This match" : "Last match"} · innings {summary.innings}
                </h3>
                <p className="summary__text">{summary.summary}</p>
                <ul className="summary__highlights">
                  {summary.highlights.map((highlight, index) => (
                    <li key={index}>{highlight}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
