import { formatOvers, type InningsSummary, type MatchState } from "@krikbuzz/shared";
import type { BattingStat, BowlingStat } from "../lib/api";
import { formatDecimal } from "../lib/format";

interface ScorecardPanelProps {
  scorecard: { batting: BattingStat[]; bowling: BowlingStat[] } | null;
  state: MatchState;
  summaries: InningsSummary[];
}

export function ScorecardPanel({ scorecard, state, summaries }: ScorecardPanelProps) {
  const innings = state.innings;
  const batting = scorecard?.batting ?? [];
  const bowling = scorecard?.bowling ?? [];

  return (
    <div className="panel-stack">
      <section className="card" aria-label="Scorecard">
        <header className="card__head">
          <div>
            <h2 className="card__title">
              Scorecard {innings ? <span className="muted muted--sm">· {innings.battingTeam} innings</span> : null}
            </h2>
            <p className="muted muted--sm">
              Live figures for the current innings. Tables scroll sideways on small screens.
            </p>
          </div>
          {innings ? (
            <span className="badge badge--ghost">
              {innings.runs}/{innings.wickets} · {innings.overs} ov
            </span>
          ) : null}
        </header>

        <h3 className="subhead">Batting</h3>
        {batting.length === 0 ? (
          <p className="muted">No balls faced yet in this innings.</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Batting card, scrollable">
            <table className="table">
              <caption className="sr-only">Batting card for the current innings</caption>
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
                    <th scope="row">{row.name}</th>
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
              <caption className="sr-only">Bowling card for the current innings</caption>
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
            {summaries.map((summary) => (
              <article key={summary.id} className="summary">
                <h3 className="subhead">Innings {summary.innings}</h3>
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
