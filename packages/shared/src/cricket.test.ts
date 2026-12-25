import { describe, expect, it } from "vitest";
import {
  ballLabel,
  bucketForRuns,
  formatOvers,
  isLegalDelivery,
  oversRemaining,
  oversToBalls,
  pointsForPrediction,
  requiredRunRate,
  round2,
  runRate,
} from "../src/cricket.js";

describe("overs", () => {
  it("formats legal balls, not deliveries", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(13)).toBe("2.1");
    expect(formatOvers(120)).toBe("20.0");
  });

  it("parses display overs back to balls", () => {
    expect(oversToBalls("2.1")).toBe(13);
    expect(oversToBalls(1)).toBe(6);
    expect(oversToBalls("bad")).toBe(0);
  });

  it("computes remaining overs", () => {
    expect(oversRemaining(120, 0)).toBe("20.0");
    expect(oversRemaining(120, 42)).toBe("13.0");
    expect(oversRemaining(120, 130)).toBe("0.0");
  });
});

describe("run rate", () => {
  it("never divides by zero", () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(10, 0)).toBe(0);
  });

  it("uses legal balls", () => {
    expect(runRate(60, 60)).toBe(6);
    expect(runRate(84, 57)).toBe(8.84);
    expect(runRate(100, 42)).toBe(14.29);
  });

  it("computes required rate", () => {
    expect(requiredRunRate(180, 100, 60, 120)).toBe(8);
    expect(requiredRunRate(180, 100, 120, 120)).toBe(0);
  });

  it("rounds without float noise", () => {
    expect(round2(8.845)).toBe(8.85);
    expect(round2(1.005)).toBe(1.01);
  });
});

describe("prediction buckets", () => {
  it("maps boundary values", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");
    expect(bucketForRuns(24)).toBe("11+");
  });

  it("scores exact and adjacent buckets", () => {
    expect(pointsForPrediction("0-5", 4)).toBe(10);
    expect(pointsForPrediction("6-10", 8)).toBe(10);
    expect(pointsForPrediction("11+", 14)).toBe(10);
    expect(pointsForPrediction("0-5", 7)).toBe(3);
    expect(pointsForPrediction("6-10", 4)).toBe(3);
    expect(pointsForPrediction("6-10", 12)).toBe(3);
    expect(pointsForPrediction("0-5", 12)).toBe(0);
    expect(pointsForPrediction("11+", 5)).toBe(0);
  });
});

describe("delivery helpers", () => {
  it("labels deliveries for the feed", () => {
    expect(ballLabel({ totalRuns: 4, wicket: false, extraType: null, runs: 4 })).toBe("4");
    expect(ballLabel({ totalRuns: 0, wicket: true, extraType: null, runs: 0 })).toBe("W");
    expect(ballLabel({ totalRuns: 1, wicket: false, extraType: "wide", runs: 0 })).toBe("wd");
    expect(ballLabel({ totalRuns: 2, wicket: false, extraType: "wide", runs: 0 })).toBe("2wd");
    expect(ballLabel({ totalRuns: 1, wicket: false, extraType: "noball", runs: 0 })).toBe("nb");
    expect(ballLabel({ totalRuns: 2, wicket: false, extraType: "noball", runs: 1 })).toBe("nb+1");
  });

  it("only normal deliveries are legal", () => {
    expect(isLegalDelivery(null)).toBe(true);
    expect(isLegalDelivery("wide")).toBe(false);
    expect(isLegalDelivery("noball")).toBe(false);
  });
});

describe("run rate rounding", () => {
  it("rounds exact halves up", () => {
    expect(runRate(121, 80)).toBe(9.08);
    expect(runRate(10, 9)).toBe(6.67);
  });
});
