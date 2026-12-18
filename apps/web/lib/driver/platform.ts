/**
 * Which phone this is.
 *
 * Only for the handful of things that genuinely differ: the maps link, the text-message link,
 * and the words that tell somebody where a setting lives. Never for hiding a feature.
 */
export type Phone = "ios" | "android" | "other";

export function phone(): Phone {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // An iPad asks for desktop sites by default and calls itself a Mac. Macs have no touch screen.
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

/** Opened from the home screen, rather than in a browser tab. */
export function isInstalled(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
