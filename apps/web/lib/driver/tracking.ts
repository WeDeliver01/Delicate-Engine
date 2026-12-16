"use client";

import { useSyncExternalStore } from "react";
import { haversineKm, type LatLng, type LocationPing } from "@delicate/contracts";
import { engine } from "./engine";

/**
 * Where the van is, for as long as this page is on the screen.
 *
 * That limit is the phone's, not ours. No browser lets a page read the position once it is
 * behind another app or the screen is off, and iPhones are the strictest. So three things make
 * the most of the time there is: the screen is asked to stay on while the driver is working, a
 * fresh position is taken the moment they come back from Maps, and positions that could not be
 * sent are kept and sent later rather than dropped.
 *
 * What is missed is missed honestly. The engine does not guess a distance across a gap; it pays
 * on the planned route instead (`measuredTrailKm`).
 */
export type TrackingState = "off" | "starting" | "on" | "denied" | "unavailable";

const POST_EVERY_MS = 20_000;
/** A van standing still is still somewhere: the recipient's map goes stale after ten minutes. */
const STILL_HERE_MS = 120_000;
const MOVED_KM = 0.03;
/** The engine takes two hundred positions at a time. */
const MAX_PENDING = 200;
/** A fix this vague came from a mast, not a satellite, and would draw a zigzag on the trail. */
const USELESS_ACCURACY_M = 300;

let state: TrackingState = "off";
let working = false;
let watch: number | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let pending: LocationPing[] = [];
let posting: Promise<void> | null = null;
let lastPostAt = 0;
let last: { at: number; location: LatLng } | null = null;
let recorded: { at: number; location: LatLng } | null = null;
const listeners = new Set<() => void>();

function setState(next: TrackingState): void {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

function take(position: GeolocationPosition, always = false): LatLng {
  const { latitude, longitude, accuracy, speed } = position.coords;
  const location = { lat: round(latitude), lng: round(longitude) };
  const now = Date.now();
  // Some Safari versions have stamped positions decades out. Believe the clock over the stamp.
  const at = Math.abs(position.timestamp - now) < 5 * 60_000 ? position.timestamp : now;
  last = { at, location };
  setState("on");

  const moved = recorded ? haversineKm(recorded.location, location) : Infinity;
  const due = !recorded || at - recorded.at >= STILL_HERE_MS;
  if (accuracy > USELESS_ACCURACY_M) return location;
  if (always || due || moved >= Math.max(MOVED_KM, accuracy / 1000)) {
    recorded = { at, location };
    pending.push({
      location,
      accuracyM: Math.round(accuracy),
      speedKmh: speed != null && speed >= 0 ? Math.round(speed * 3.6) : null,
      recordedAt: new Date(at).toISOString(),
    });
    if (pending.length > MAX_PENDING) pending = pending.slice(-MAX_PENDING);
  }
  if (now - lastPostAt >= POST_EVERY_MS) void sendPositions();
  return location;
}

/** Send what is waiting. Kept for next time if it does not go: the trail is what fuel is paid on. */
export function sendPositions(): Promise<void> {
  posting ??= (async () => {
    const batch = pending;
    if (batch.length === 0) return;
    pending = [];
    lastPostAt = Date.now();
    try {
      await engine("/v1/driver/location", { json: { pings: batch } });
    } catch {
      pending = [...batch, ...pending].slice(-MAX_PENDING);
    }
  })().finally(() => {
    posting = null;
  });
  return posting;
}

function failed(error: GeolocationPositionError): void {
  if (error.code === error.PERMISSION_DENIED) {
    stopWatch();
    setState("denied");
  } else if (state !== "on") {
    setState("unavailable");
  }
}

function startWatch(): void {
  if (watch !== null) return;
  if (!("geolocation" in navigator)) return setState("unavailable");
  if (state !== "on") setState("starting");
  watch = navigator.geolocation.watchPosition((p) => take(p), failed, {
    enableHighAccuracy: true,
    maximumAge: 10_000,
    timeout: 30_000,
  });
}

function stopWatch(): void {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
}

/** Nothing heard for a while: ask outright, because a parked phone's watcher says nothing. */
function nudge(): void {
  if (document.visibilityState !== "visible") return;
  if (state === "denied" || (last && Date.now() - last.at < STILL_HERE_MS)) {
    void sendPositions();
    return;
  }
  navigator.geolocation.getCurrentPosition((p) => take(p), failed, {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 20_000,
  });
}

// ── keeping the screen on ─────────────────────────────────────────────────────

let wakeLock: WakeLockSentinel | null = null;

async function keepAwake(): Promise<void> {
  if (!working || wakeLock || document.visibilityState !== "visible") return;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (!working) return void lock.release();
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
    });
  } catch {
    // An older phone, or one saving battery. The trail pauses when the screen goes off.
  }
}

function onVisibility(): void {
  if (document.visibilityState === "hidden") {
    void sendPositions();
    return;
  }
  // Back from Maps. Safari can leave the old watcher running and silent, so start a new one.
  stopWatch();
  startWatch();
  nudge();
  void keepAwake();
}

/**
 * Make tracking match whether the driver is working: online, or holding stops that are not done.
 * Off the clock with nothing left, it stops. A driver's position then is their own.
 */
export function setWorking(next: boolean): void {
  if (next === working) return;
  working = next;
  if (next) {
    startWatch();
    void keepAwake();
    timer = setInterval(nudge, 60_000);
    document.addEventListener("visibilitychange", onVisibility);
  } else {
    stopWatch();
    if (timer) clearInterval(timer);
    timer = null;
    document.removeEventListener("visibilitychange", onVisibility);
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
    void sendPositions();
    setState("off");
  }
}

/** The driver has changed the setting and wants another go. */
export function askAgain(): void {
  stopWatch();
  setState("starting");
  startWatch();
}

/** Signing out: the next driver on this phone must not inherit this one's trail. */
export async function endTracking(): Promise<void> {
  setWorking(false);
  await within(sendPositions(), 3_000);
  pending = [];
  last = null;
  recorded = null;
}

function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([work, new Promise<null>((done) => setTimeout(() => done(null), ms))]);
}

/**
 * Where the driver is standing as they record something, or null if the phone will not say.
 *
 * Never in the way: a few seconds at most, and a refusal just means the work is recorded without
 * a place. The trail goes ahead of it, because the engine measures the distance when the delivery
 * arrives and a position sent afterwards is too late to count.
 */
export async function positionNow(): Promise<LatLng | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return null;
  if (state === "denied") return null;
  let here = last && Date.now() - last.at < 15_000 ? last.location : null;
  here ??= await within(
    new Promise<LatLng | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(take(p, true)),
        () => resolve(null),
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 7_000 },
      );
    }),
    8_000,
  );
  // One may already be on its way without the position just taken, so let it finish first.
  const sent = (posting ?? Promise.resolve()).then(() => sendPositions());
  await within(sent, 4_000);
  return here;
}

export function useTracking(): TrackingState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => state,
    () => "off" as const,
  );
}
