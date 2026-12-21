import type { LeaderboardEntry } from "@krikbuzz/shared";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId: string | null;
}

const MEDALS: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  const myRow = currentUserId ? entries.find((entry) => entry.userId === currentUserId) : undefined;

  return (
    <section className="card" aria-label="Fan leaderboard">
      <header className="card__head">
        <div>
          <h2 className="card__title">Leaderboard</h2>
          <p className="muted muted--sm">
            Scored at the end of every over: 10 points exact bucket, 3 points adjacent bucket.
          </p>
        </div>
        <span className="badge badge--ghost">{entries.length} fan{entries.length === 1 ? "" : "s"}</span>
      </header>

      {entries.length === 0 ? (
        <div className="empty empty--compact">
          <div className="empty__icon" aria-hidden="true">🏆</div>
          <p className="empty__title">No scores yet</p>
          <p className="muted">
            The table fills up when the first over is complete. Make a prediction before the next ball to get on it.
          </p>
        </div>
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
                <th scope="col" className="num">Scored</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const mine = entry.userId === currentUserId;
                return (
                  <tr key={entry.userId} className={mine ? "table__row--me" : undefined}>
                    <td className="num">
                      <span aria-hidden="true">{MEDALS[entry.rank] ?? ""}</span> {entry.rank}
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
          You&apos;re ranked <strong>#{myRow.rank}</strong> with <strong>{myRow.points}</strong> points from{" "}
          {myRow.predictions} scored over{myRow.predictions === 1 ? "" : "s"}.
        </p>
      ) : null}
    </section>
  );
}
