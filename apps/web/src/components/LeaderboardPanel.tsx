import type { LeaderboardEntry } from "@krikbuzz/shared";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId: string | null;
}

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  const myRow = currentUserId ? entries.find((entry) => entry.userId === currentUserId) : undefined;

  return (
    <section className="box" aria-label="Fan leaderboard">
      <h2 className="box__title">Prediction leaderboard</h2>
      <p className="box__intro">10 points for the right range, 3 for the one next to it. Updated after every over.</p>

      {entries.length === 0 ? (
        <p className="empty">No overs have been scored yet. Predict the next over to get on the board.</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Leaderboard table, scrollable">
          <table className="table">
            <caption className="sr-only">Fan leaderboard ranked by prediction points</caption>
            <thead>
              <tr>
                <th scope="col" className="num">Rank</th>
                <th scope="col">Fan</th>
                <th scope="col" className="num">Points</th>
                <th scope="col" className="num">Exact</th>
                <th scope="col" className="num">Overs</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const mine = entry.userId === currentUserId;
                return (
                  <tr key={entry.userId} className={mine ? "table__row--me" : undefined}>
                    <td className="num">
                      {entry.rank}
                    </td>
                    <th scope="row">
                      {entry.name}
                      {mine ? <span className="chat-msg__you">you</span> : null}
                    </th>
                    <td className="num">
                      <strong>{entry.points}</strong>
                    </td>
                    <td className="num">{entry.exact}</td>
                    <td className="num">{entry.predictions}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {myRow ? (
        <p className="leaderboard__mine" role="status">
          You are <strong>#{myRow.rank}</strong> with <strong>{myRow.points}</strong> points from{" "}
          {myRow.predictions} scored over{myRow.predictions === 1 ? "" : "s"}.
        </p>
      ) : null}
    </section>
  );
}
