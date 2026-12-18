"use client";

import { useSearchParams } from "next/navigation";

/**
 * Moving between the driver's screens without asking the server for anything.
 *
 * Every screen is the one page at /driver with a different query string. A page per stop would
 * be the usual build, and would mean that opening the next drop needs a signal; this way the
 * whole day is in the driver's hand once it has loaded. The phone's back button and back swipe
 * still work, because these are real history entries.
 */
export type View =
  | { name: "day" }
  | { name: "drop"; id: string }
  | { name: "collection"; id: string }
  | { name: "fuel" }
  | { name: "earnings" };

export function useView(): View {
  const params = useSearchParams();
  const drop = params.get("drop");
  if (drop) return { name: "drop", id: drop };
  const collection = params.get("collection");
  if (collection) return { name: "collection", id: collection };
  const screen = params.get("screen");
  if (screen === "fuel" || screen === "earnings") return { name: screen };
  return { name: "day" };
}

function href(view: View): string {
  switch (view.name) {
    case "drop":
    case "collection":
      return `/driver?${view.name}=${encodeURIComponent(view.id)}`;
    case "fuel":
    case "earnings":
      return `/driver?screen=${view.name}`;
    case "day":
      return "/driver";
  }
}

export function openView(view: View): void {
  window.history.pushState({ fromDriverApp: true }, "", href(view));
}

/** Back to where they were, or to the day when this screen was opened from a link or a reload. */
export function goBack(): void {
  const state = window.history.state as { fromDriverApp?: boolean } | null;
  if (state?.fromDriverApp) window.history.back();
  else window.history.replaceState(null, "", "/driver");
}
