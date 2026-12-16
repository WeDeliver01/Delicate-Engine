"use client";

import type { QueuedAction } from "@delicate/contracts/driver";

/**
 * Where unsent work waits: the browser's own database.
 *
 * Not localStorage, which stops at about five megabytes and would be full after a handful of
 * deliveries with photographs. One record per action rather than one list, so two tabs open on
 * the same phone cannot write over each other's work.
 *
 * Every function answers rather than throws. A private window may refuse storage altogether, and
 * the caller needs to know that — it is the difference between "saved on your phone" and "keep
 * this page open" — but it is never a reason to lose the delivery.
 */
export type StoredAction = QueuedAction & { driverId: string };

const DB = "delicate-driver";
const STORE = "actions";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((err: unknown) => {
    opening = null;
    throw err;
  });
  return opening;
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      // Resolved when the transaction commits, not when the request succeeds: until then the
      // write can still be rolled back.
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  try {
    return await attempt();
  } catch {
    // Safari drops the connection while a page is in the background. Open it again, once.
    opening = null;
    return attempt();
  }
}

export async function putAction(action: StoredAction): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put(action));
    return true;
  } catch {
    return false;
  }
}

export async function deleteAction(id: string): Promise<void> {
  try {
    await run("readwrite", (store) => store.delete(id));
  } catch {
    /* nothing was stored, or it will be sent again and the engine will recognise it */
  }
}

/** Null when storage is unavailable, which is not the same as there being nothing in it. */
export async function readActions(driverId: string): Promise<StoredAction[] | null> {
  try {
    const all = (await run("readonly", (store) => store.getAll())) as StoredAction[];
    return all.filter((a) => a.driverId === driverId).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return null;
  }
}
