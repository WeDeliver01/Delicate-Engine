"use client";

/**
 * Let the page itself open with no signal.
 *
 * The worker keeps a copy of /driver and the scripts it is made of, so a page the phone threw
 * away while the driver was in Maps comes back in a basement. It is told which files to keep
 * because it starts after they have already been fetched.
 *
 * Production only. In development the scripts change under the same names, and a worker that
 * remembers them serves yesterday's code.
 */
export async function keepOffline(): Promise<void> {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  try {
    // Asks the browser not to clear unsent deliveries when the phone runs low on space.
    void navigator.storage?.persist?.();
    const registration = await navigator.serviceWorker.register("/driver-sw.js", {
      scope: "/driver",
    });
    await navigator.serviceWorker.ready;
    const assets = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((url) => url.startsWith(`${window.location.origin}/_next/static/`));
    registration.active?.postMessage({ type: "keep", assets: [...new Set(assets)] });
  } catch {
    /* no worker: the page needs a signal to open, and works the same once it has */
  }
}
