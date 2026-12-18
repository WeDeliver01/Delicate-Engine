import { describe, expect, it } from "vitest";
import { measuredTrailKm, type TrailPoint } from "./trail.js";

const START = new Date("2026-12-16T08:00:00.000Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

/** A point `km` north of the start; a degree of latitude is close to 111.2 km. */
const north = (km: number) => ({ lat: -25.78 + km / 111.2, lng: 28.27 });
const point = (minutes: number, km: number): TrailPoint => ({
  location: north(km),
  at: at(minutes),
});

describe("measuredTrailKm", () => {
  it("adds up a trail that was watched throughout", () => {
    const points = [0, 1, 2, 3, 4, 5].map((i) => point(i, i));
    expect(measuredTrailKm({ points, from: START, to: at(5) })).toBeCloseTo(5, 1);
  });

  it("refuses to measure across a drive it did not see", () => {
    // The driver opened Maps at the collection and came back to the page at the door.
    const points = [point(0, 0), point(1, 0.1), point(25, 14), point(26, 14)];
    expect(measuredTrailKm({ points, from: START, to: at(26) })).toBeNull();
  });

  it("does not mistake a van standing still for a hole", () => {
    const points = [point(0, 0), point(1, 1), point(2, 2), point(22, 2.05), point(23, 3)];
    expect(measuredTrailKm({ points, from: START, to: at(23) })).toBeCloseTo(3, 1);
  });

  it("refuses a trail that stopped long before the delivery, when nothing says where it ended", () => {
    const points = [point(0, 0), point(1, 0.05)];
    expect(measuredTrailKm({ points, from: START, to: at(30) })).toBeNull();
    expect(measuredTrailKm({ points, from: START, to: at(30), endedAt: north(12) })).toBeNull();
  });

  it("accepts a quiet end when the delivery was made where the trail stopped", () => {
    const points = [point(0, 0), point(1, 1), point(2, 2)];
    expect(measuredTrailKm({ points, from: START, to: at(15), endedAt: north(2) })).toBeCloseTo(
      2,
      1,
    );
  });

  it("refuses a trail that only began well after the collection", () => {
    const points = [point(20, 10), point(21, 11)];
    expect(measuredTrailKm({ points, from: START, to: at(21) })).toBeNull();
    expect(measuredTrailKm({ points, from: START, to: at(21), startedAt: north(0) })).toBeNull();
  });

  it("never counts the two ends as distance", () => {
    // Sent late from a queue: the door named in the delivery is nowhere near the van by now.
    const points = [point(0, 0), point(1, 1), point(2, 2)];
    expect(measuredTrailKm({ points, from: START, to: at(2), endedAt: north(30) })).toBeCloseTo(
      2,
      1,
    );
  });

  it("has nothing to say about fewer than two positions", () => {
    expect(measuredTrailKm({ points: [], from: START, to: at(5) })).toBeNull();
    expect(measuredTrailKm({ points: [point(1, 1)], from: START, to: at(5) })).toBeNull();
  });
});
