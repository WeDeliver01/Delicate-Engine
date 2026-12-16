"use client";

import { useEffect, useState } from "react";

export interface Draft {
  receivedBy: string;
  note: string;
  photos: string[];
}

const EMPTY: Draft = { receivedBy: "", note: "", photos: [] };
const key = (shipmentId: string) => `delicate.driver.draft.${shipmentId}`;

/**
 * A half-finished proof of delivery, kept until it is sent.
 *
 * Opening the camera puts the page in the background, and a phone short of memory throws the page
 * away while the picture is being taken. The driver would come back to an empty form with the
 * recipient gone back inside.
 */
export function useDraft(shipmentId: string) {
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      const raw = window.sessionStorage.getItem(key(shipmentId));
      return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) } : EMPTY;
    } catch {
      return EMPTY;
    }
  });
  useEffect(() => {
    try {
      if (draft === EMPTY) window.sessionStorage.removeItem(key(shipmentId));
      else window.sessionStorage.setItem(key(shipmentId), JSON.stringify(draft));
    } catch {
      /* full or unavailable: the form still works, it just would not survive a reload */
    }
  }, [draft, shipmentId]);
  return {
    draft,
    update: (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change })),
    clear: () => setDraft(EMPTY),
  };
}
