import { describe, expect, it } from "vitest";
import type { Ball, InningsState, MatchState, Prediction } from "@krikbuzz/shared";
import {
  ballAnnouncement,
  chaseText,
  formatDecimal,
  openOverFor,
  stateAfterBall,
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
    previousResult: null,
    openPrediction: { cycle: 1, innings: 2, over: 13 },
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
  it("describes an over that has not started", () => {
    const info = openOverFor(state());
    expect(info).toMatchObject({ innings: 2, over: 13 });
    expect(info.reason).toContain("hasn't started");
  });

  it("describes the next over while one is in progress", () => {
    const info = openOverFor(state({ openPrediction: { cycle: 1, innings: 2, over: 14 } }));
    expect(info).toMatchObject({ over: 14 });
    expect(info.reason).toContain("Open while over 13 is bowled");
  });

  it("points at the next match when this one is ending", () => {
    const info = openOverFor(state({ openPrediction: { cycle: 2, innings: 1, over: 1 } }));
    expect(info).toMatchObject({ cycle: 2, innings: 1, over: 1 });
    expect(info.reason).toContain("next match");
  });
});

describe("stateAfterBall", () => {
  const after = (overrides: Partial<Ball>) =>
    stateAfterBall(state(), { ...ball, innings: 2, over: 13, ...overrides }).openPrediction;

  it("locks the over on its first delivery, even a wide", () => {
    expect(after({ legal: false, extraType: "wide", ballInOver: 0 })).toEqual({ cycle: 1, innings: 2, over: 14 });
    expect(after({ legal: true, ballInOver: 1 })).toEqual({ cycle: 1, innings: 2, over: 14 });
  });

  it("keeps the next over open between overs", () => {
    expect(after({ legal: true, ballInOver: 6 })).toEqual({ cycle: 1, innings: 2, over: 14 });
    // A wide after the fifth legal ball does not end the over.
    expect(after({ legal: false, extraType: "wide", ballInOver: 5 })).toEqual({ cycle: 1, innings: 2, over: 14 });
  });

  it("offers the chase during the last over of the first innings, and the next match in the last of all", () => {
    expect(after({ innings: 1, over: 20, ballInOver: 2 })).toEqual({ cycle: 1, innings: 2, over: 1 });
    expect(after({ innings: 2, over: 20, ballInOver: 2 })).toEqual({ cycle: 2, innings: 1, over: 1 });
  });
});

const ball: Ball = {
  matchId: "demo", seq: 121, cycle: 1, innings: 2, over: 13, ballInOver: 1, legal: true,
  batter: "V Kohli", bowler: "P Cummins", runs: 0, extras: 0, extraType: null, totalRuns: 0,
  wicket: false, wicketType: null, dismissed: null,
  score: { runs: 120, wickets: 3, overs: "12.1", legalBalls: 73, runRate: 9.86 },
  commentary: null, commentarySource: null, createdAt: new Date(0).toISOString(),
};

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
    commentarySource: null,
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
