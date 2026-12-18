"use client";

import type { Driver, DriverDay } from "@delicate/contracts";

/**
 * The last day the engine served, kept on the phone.
 *
 * A browser throws a page away when the driver spends a while in Maps, and loads it again when
 * they come back — sometimes in a place with no signal. Without this they would be looking at an
 * error where the address they are standing outside used to be.
 *
 * Only ever shown when the engine cannot be reached, and cleared on sign-out: it holds
 * recipients' names and numbers.
 */
export interface DriverMe {
  driver: Driver;
  owedEarningsCents: number;
  owedFuelCents: number;
}

export interface Snapshot {
  me: DriverMe;
  day: DriverDay;
  savedAt: string;
}

export const DRIVER_SNAPSHOT_KEY = "delicate.driver.snapshot";

export function saveSnapshot(me: DriverMe, day: DriverDay): void {
  try {
    const snapshot: Snapshot = { me, day, savedAt: new Date().toISOString() };
    window.localStorage.setItem(DRIVER_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage full or unavailable: the live copy still works */
  }
}

export function readSnapshot(): Snapshot | null {
  try {
    const raw = window.localStorage.getItem(DRIVER_SNAPSHOT_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<Snapshot>) : null;
    return value?.me?.driver?.id && Array.isArray(value.day?.stops) ? (value as Snapshot) : null;
  } catch {
    return null;
  }
}
