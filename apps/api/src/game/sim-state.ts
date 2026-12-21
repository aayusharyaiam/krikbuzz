/** Innings simulation state persisted on the match row so restarts resume cleanly. */
export interface SimState {
  cycle: number;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  battingOrder: string[];
  bowlingAttack: string[];
  striker: string;
  nonStriker: string;
  bowler: string;
  /** Index in battingOrder of the next batter to walk in. */
  nextBatterIndex: number;
  /** Index in bowlingAttack of the bowler currently bowling. */
  bowlerIndex: number;
}

export function parseSimState(raw: string | null): SimState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SimState;
    if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray(parsed.battingOrder) &&
      Array.isArray(parsed.bowlingAttack) &&
      typeof parsed.striker === "string" &&
      typeof parsed.bowler === "string"
    ) {
      return parsed;
    }
  } catch {
    // fall through
  }
  return null;
}
