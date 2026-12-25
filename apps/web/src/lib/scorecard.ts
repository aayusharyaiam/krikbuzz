import type { Ball, BattingStat, BowlingStat, InningsCard } from "@krikbuzz/shared";

function change<T extends { name: string }>(rows: readonly T[], blank: T, patch: (row: T) => T): T[] {
  const exists = rows.some((row) => row.name === blank.name);
  return (exists ? rows : [...rows, blank]).map((row) => (row.name === blank.name ? patch(row) : row));
}

/**
 * Add one delivery to the batting and bowling cards, with the same rules the
 * server applies in SQL, so the card is right on every ball without refetching.
 */
export function applyBallToCards(cards: readonly InningsCard[], ball: Ball, battingTeam: string): InningsCard[] {
  const current = cards.find((card) => card.innings === ball.innings) ?? {
    innings: ball.innings,
    battingTeam,
    batting: [],
    bowling: [],
  };
  const blankBatter: BattingStat = { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null };
  const blankBowler: BowlingStat = { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0 };
  const ranOut = ball.wicketType === "run out";

  const batting = change(current.batting, blankBatter, (row) => ({
    ...row,
    runs: row.runs + ball.runs,
    balls: row.balls + (ball.extraType === "wide" ? 0 : 1),
    fours: row.fours + (ball.legal && ball.runs === 4 ? 1 : 0),
    sixes: row.sixes + (ball.legal && ball.runs === 6 ? 1 : 0),
    dismissal:
      ball.wicket && ball.dismissed === row.name
        ? ranOut
          ? "run out"
          : `${ball.wicketType ?? "out"} b ${ball.bowler}`
        : row.dismissal,
  })).sort((a, b) => b.runs - a.runs || a.balls - b.balls);

  const bowling = change(current.bowling, blankBowler, (row) => ({
    ...row,
    legalBalls: row.legalBalls + (ball.legal ? 1 : 0),
    runs: row.runs + ball.totalRuns,
    wickets: row.wickets + (ball.wicket && !ranOut ? 1 : 0),
  })).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  return [...cards.filter((card) => card.innings !== ball.innings), { ...current, batting, bowling }].sort(
    (a, b) => a.innings - b.innings,
  );
}
