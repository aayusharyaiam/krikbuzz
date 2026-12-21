import { describe, expect, it } from "vitest";
import type { Ball, InningsState, MatchState, Prediction } from "@krikbuzz/shared";
import {
  ballAnnouncement,
  chaseText,
  formatDecimal,
  openOverFor,
  predictionOutcomeClass,
  predictionOutcomeLabel,
  timeAgo,
} from "./format";

function innings(overrides: Partial<InningsState> = {}): InningsState {
  return {
    matchId: "demo",
    cycle: 1,
    innings: 2,
    battingTeam: "India",
    bowlingTeam: "Australia",
    runs: 120,
    wickets: 3,
    legalBalls: 72,
    overs: "12.0",
    runRate: 10,
    target: 181,
    status: "live",
    ...overrides,
  };
}

function state(overrides: Partial<MatchState> = {}): MatchState {
  return {
    id: "demo",
    name: "India vs Australia",
    teamA: "India",
    teamB: "Australia",
    venue: "Wankhede",
    formatOvers: 20,
    status: "live",
    currentInnings: 2,
    currentOver: 13,
    cycle: 1,
    result: null,
    innings: innings(),
    score: { runs: 120, wickets: 3, overs: "12.0", legalBalls: 72, runRate: 10 },
    lastSeq: 120,
    batting: { striker: "V Kohli", nonStriker: "R Sharma", bowler: "P Cummins" },
    ...overrides,
  };
}

function prediction(overrides: Partial<Prediction> = {}): Prediction {
  return {
    id: "p1",
    matchId: "demo",
    userId: "u1",
    cycle: 1,
    innings: 1,
    over: 3,
    bucket: "6-10",
    points: null,
    scored: false,
    createdAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

describe("time formatting", () => {
  const now = Date.parse("2026-12-21T12:00:00.000Z");

  it("formats relative chat timestamps", () => {
    expect(timeAgo("2026-12-21T11:59:58.000Z", now)).toBe("just now");
    expect(timeAgo("2026-12-21T11:59:45.000Z", now)).toBe("15s ago");
    expect(timeAgo("2026-12-21T11:57:00.000Z", now)).toBe("3m ago");
    expect(timeAgo("2026-12-21T09:00:00.000Z", now)).toBe("3h ago");
    expect(timeAgo("2026-12-18T12:00:00.000Z", now)).toBe("3d ago");
    expect(timeAgo("not-a-date", now)).toBe("");
  });

  it("formats run rates with two decimals", () => {
    expect(formatDecimal(6.666)).toBe("6.67");
    expect(formatDecimal(Number.NaN)).toBe("0.00");
  });
});

describe("openOverFor", () => {
  it("opens the current over at the start of an over", () => {
    const info = openOverFor(state({ currentOver: 4, innings: innings({ legalBalls: 18 }) }), innings({ legalBalls: 18 }));
    expect(info).toMatchObject({ open: true, over: 4, startsNext: false });
  });

  it("opens the next over while the current over is in progress", () => {
    const midway = state({ currentOver: 13, innings: innings({ legalBalls: 73 }) });
    const info = openOverFor(midway, midway.innings);
    expect(info).toMatchObject({ open: true, over: 14, startsNext: true });
    expect(info.reason).toContain("Open until over 13 ends");
    // At the start of over 13 the current over itself is open.
    expect(openOverFor(state(), innings())).toMatchObject({ open: true, over: 13, startsNext: false });
  });

  it("closes predictions when the innings or match is over", () => {
    expect(openOverFor(state({ status: "completed" }), innings()).open).toBe(false);
    expect(openOverFor(state({ innings: innings({ status: "completed" }) }), innings({ status: "completed" })).open).toBe(false);
    expect(openOverFor(state({ innings: null }), null).over).toBeNull();
  });

  it("closes when there are no overs left to predict", () => {
    const finalOver = state({ currentOver: 20, formatOvers: 20, innings: innings({ legalBalls: 117 }) });
    expect(openOverFor(finalOver, finalOver.innings)).toMatchObject({ open: false, over: null });
    const afterEnd = state({ currentOver: 21, formatOvers: 20, innings: innings({ legalBalls: 120 }) });
    expect(openOverFor(afterEnd, afterEnd.innings).open).toBe(false);
  });
});

describe("prediction outcome labels", () => {
  it("maps points to labels and pill classes", () => {
    expect(predictionOutcomeLabel(prediction())).toBe("Pending");
    expect(predictionOutcomeClass(prediction())).toBe("pending");
    expect(predictionOutcomeLabel(prediction({ scored: true, points: 10 }))).toBe("+10 exact");
    expect(predictionOutcomeClass(prediction({ scored: true, points: 10 }))).toBe("exact");
    expect(predictionOutcomeLabel(prediction({ scored: true, points: 3 }))).toBe("+3 adjacent");
    expect(predictionOutcomeClass(prediction({ scored: true, points: 3 }))).toBe("adjacent");
    expect(predictionOutcomeLabel(prediction({ scored: true, points: 0 }))).toBe("0 missed");
    expect(predictionOutcomeClass(prediction({ scored: true, points: 0 }))).toBe("missed");
  });
});

describe("chaseText", () => {
  it("computes need from balls and required rate", () => {
    expect(chaseText(state())).toBe("Need 61 from 48 balls · RRR 7.63");
    // 1 ball left, 2 needed.
    const tight = state({
      currentOver: 20,
      innings: innings({ legalBalls: 119, runs: 179, target: 181 }),
    });
    expect(chaseText(tight)).toBe("Need 2 from 1 ball · RRR 12.00");
  });

  it("returns null when not a live chase", () => {
    expect(chaseText(state({ innings: innings({ innings: 1, target: null }) }))).toBeNull();
    expect(chaseText(state({ status: "completed" }))).toBeNull();
    expect(chaseText(state({ innings: innings({ legalBalls: 120 }) }))).toBeNull();
  });
});

describe("ballAnnouncement", () => {
  const base: Ball = {
    matchId: "demo",
    seq: 12,
    cycle: 1,
    innings: 1,
    over: 2,
    ballInOver: 6,
    legal: true,
    batter: "V Kohli",
    bowler: "P Cummins",
    runs: 0,
    extras: 0,
    extraType: null,
    totalRuns: 0,
    wicket: false,
    wicketType: null,
    dismissed: null,
    score: { runs: 20, wickets: 2, overs: "2.0", legalBalls: 12, runRate: 10 },
    commentary: null,
    createdAt: "2026-12-21T00:00:00.000Z",
  };

  it("describes wickets, extras, boundaries and dots for screen readers", () => {
    expect(ballAnnouncement({ ...base, wicket: true, wicketType: "caught", dismissed: "V Kohli" })).toContain("Wicket! V Kohli out caught");
    expect(ballAnnouncement({ ...base, extraType: "wide", extras: 1, totalRuns: 1 })).toBe("Wide from P Cummins. 20/2.");
    expect(ballAnnouncement({ ...base, extraType: "noball", runs: 4, totalRuns: 5 })).toContain("No ball from P Cummins, 4 off the bat");
    expect(ballAnnouncement({ ...base, runs: 4, totalRuns: 4 })).toContain("Four!");
    expect(ballAnnouncement({ ...base, runs: 6, totalRuns: 6 })).toContain("Six!");
    expect(ballAnnouncement(base)).toBe("Dot ball from P Cummins to V Kohli. 20/2.");
    expect(ballAnnouncement({ ...base, runs: 1, totalRuns: 1 })).toBe("1 run for V Kohli. 20/2.");
  });
});
