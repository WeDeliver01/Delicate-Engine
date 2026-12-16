import type { LatLng } from "./dto/geo.js";
import { haversineKm } from "./pricing.js";

/**
 * How far a van went, judged from the positions its driver's phone reported — or an admission
 * that the positions cannot say.
 *
 * Adding up the hops between positions is only a measurement while the phone was reporting
 * throughout. A web page stops reporting the moment the driver opens Maps or locks the phone,
 * and then the sum is a straight line drawn across however many kilometres went unseen. Fuel
 * and, where the rules say so, earnings are paid on this figure, so the error is always in the
 * same direction: the driver is short. A trail with a hole in it is therefore not a short
 * trail, it is no trail, and the caller falls back to the planned distance.
 *
 * A quiet phone is not a hole. A van standing at a door for twenty minutes reports nothing and
 * has gone nowhere, so a gap counts only when the van turns up somewhere else at the end of it.
 */

export interface TrailPoint {
  location: LatLng;
  at: Date;
}

/** A silence shorter than this is ordinary: a tunnel, a lift, a slow fix. */
export const TRAIL_GAP_MS = 5 * 60_000;

/** Moving further than this during a silence means driving that nobody measured. */
export const TRAIL_GAP_KM = 1;

function isHole(a: TrailPoint, b: TrailPoint): boolean {
  return (
    b.at.getTime() - a.at.getTime() > TRAIL_GAP_MS &&
    haversineKm(a.location, b.location) > TRAIL_GAP_KM
  );
}

/**
 * Kilometres along the trail between two instants, or null when it was not watched throughout.
 *
 * `startedAt` and `endedAt` are where the driver was when they collected and when they delivered,
 * if the phone said. They are evidence about the two ends only and never add distance: a
 * delivery sent late, from a queue, names a door the van has long since left.
 */
export function measuredTrailKm(input: {
  points: TrailPoint[];
  from: Date;
  to: Date;
  startedAt?: LatLng | null;
  endedAt?: LatLng | null;
}): number | null {
  const points = input.points
    .filter((p) => p.at >= input.from && p.at <= input.to)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return null;

  // Silence at either end, with nothing to say the van stood still through it.
  if (first.at.getTime() - input.from.getTime() > TRAIL_GAP_MS) {
    if (!input.startedAt || isHole({ location: input.startedAt, at: input.from }, first))
      return null;
  }
  if (input.to.getTime() - last.at.getTime() > TRAIL_GAP_MS) {
    if (!input.endedAt || isHole(last, { location: input.endedAt, at: input.to })) return null;
  }

  let km = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (isHole(a, b)) return null;
    km += haversineKm(a.location, b.location);
  }
  return Math.round(km * 100) / 100;
}
