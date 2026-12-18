"use client";

import { useSyncExternalStore } from "react";
import {
  due,
  enqueue,
  isRetryable,
  markStuck,
  recordFailure,
  remove,
  unstick,
  type NewAction,
  type Queue,
} from "@delicate/contracts/driver";
import { ApiRequestError } from "@/lib/api";
import { engine } from "./engine";
import { deleteAction, putAction, readActions } from "./store";

/**
 * Work the driver has done that the engine has not heard about yet.
 *
 * Everything that records work — collected, delivered, failed, a status, an arrival — is written
 * to the phone first and sent second. The order matters more here than in the native app: a
 * browser stops a page dead when the driver locks the phone, and "marked it delivered and put the
 * phone away" is exactly what a driver does. Written first, it is sent when the page next wakes.
 *
 * Actions go oldest first, so a collection lands before the drops that depend on it. They belong
 * to the driver who made them: a second driver signing in on the same phone neither sees nor
 * sends the first one's, and the first one's are still there when they sign back in.
 */

/** Long enough for three photographs on a poor signal; short enough not to look frozen. */
const SEND_TIMEOUT_MS = 45_000;

let owner: string | null = null;
let queue: Queue = [];
/** Held in memory alone: still being written, or refused by a phone that is out of space. */
const unsaved = new Set<string>();
const listeners = new Set<() => void>();

function set(next: Queue): void {
  queue = next;
  listeners.forEach((l) => l());
}

/** Whose work this is. Called once the engine, or the last saved day, has said who is here. */
export async function openOutbox(driverId: string): Promise<void> {
  if (owner === driverId) return;
  owner = driverId;
  unsaved.clear();
  set([]);
  await reload();
}

async function reload(): Promise<void> {
  if (!owner) return;
  const stored = await readActions(owner);
  // No storage on this browser: what is in memory is all there is, so leave it alone.
  if (!stored) return;
  // The disk is right about everything except what never reached it, which must not be lost.
  const known = new Set(stored.map((a) => a.id));
  set([...stored, ...queue.filter((a) => unsaved.has(a.id) && !known.has(a.id))]);
}

async function save(id: string): Promise<boolean> {
  const action = queue.find((a) => a.id === id);
  if (!action || !owner) return false;
  const saved = await putAction({ ...action, driverId: owner });
  if (saved) unsaved.delete(id);
  else unsaved.add(id);
  return saved;
}

async function drop(id: string): Promise<void> {
  unsaved.delete(id);
  set(remove(queue, id));
  await deleteAction(id);
}

// ── one pass at a time ────────────────────────────────────────────────────────

let chain: Promise<unknown> = Promise.resolve();

function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job);
  chain = run.catch(() => undefined);
  return run;
}

interface Pass {
  landed: number;
  refused: Map<string, ApiRequestError>;
}

/** Send what is waiting. `everything` ignores the back-off, for when the driver is watching. */
async function pass(everything: boolean): Promise<Pass> {
  const result: Pass = { landed: 0, refused: new Map() };
  await reload();
  const list = everything
    ? queue.filter((a) => !a.stuck).sort((a, b) => a.createdAt - b.createdAt)
    : due(queue, Date.now());
  /** Bookings with something unsent ahead: what follows must not overtake it. */
  const held = new Set<string>();

  for (const action of list) {
    if (action.bookingId && held.has(action.bookingId)) continue;
    try {
      await engine(action.path, { json: action.body, waitMs: SEND_TIMEOUT_MS });
      await drop(action.id);
      result.landed++;
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : 0;
      const message = err instanceof Error ? err.message : String(err);
      // A lapsed sign-in says nothing about the work. Keep it, and it goes once they are back in.
      if (isRetryable(status) || status === 401) {
        set(recordFailure(queue, action.id, message, Date.now()));
        await save(action.id);
        if (action.bookingId) held.add(action.bookingId);
        // No network, or no session: the rest would fail the same way.
        if (status === 0 || status === 401) break;
      } else {
        set(markStuck(queue, action.id, message));
        await save(action.id);
        if (err instanceof ApiRequestError) result.refused.set(action.id, err);
      }
    }
  }
  return result;
}

// ── what the screens use ──────────────────────────────────────────────────────

export interface Submitted {
  /** The engine has it. */
  landed: boolean;
  /** It is on the phone's disk, and survives the page being closed. */
  saved: boolean;
}

/**
 * Record a piece of work and send it if possible.
 *
 * A refusal the engine means is thrown straight back to the screen — the driver is standing there
 * and can act on "this shipment is not yours" — and is not left in the queue as well.
 */
export async function submit(action: NewAction): Promise<Submitted> {
  unsaved.add(action.id);
  set(enqueue(queue, action, Date.now()));
  const saved = await save(action.id);
  const { refused } = await inTurn(() => pass(true));
  const refusal = refused.get(action.id);
  if (refusal) {
    await drop(action.id);
    throw refusal;
  }
  return { landed: !queue.some((a) => a.id === action.id), saved };
}

/** Try whatever is due. Says how many landed, so the caller knows to re-read the day. */
export async function flush(everything = false): Promise<number> {
  if (!owner) return 0;
  return (await inTurn(() => pass(everything))).landed;
}

export async function retry(id: string): Promise<number> {
  set(unstick(queue, id, Date.now()));
  await save(id);
  return flush();
}

export async function discard(id: string): Promise<void> {
  await drop(id);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const EMPTY: Queue = [];

/** The queue as React state, so a card can say "Sending…" and the day can say how many wait. */
export function useOutbox(): Queue {
  return useSyncExternalStore(
    subscribe,
    () => queue,
    () => EMPTY,
  );
}
