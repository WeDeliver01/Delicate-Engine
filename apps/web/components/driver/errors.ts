import { ApiRequestError } from "@/lib/api";

/** What to tell somebody standing at a gate, which is never "could not reach the engine at /api". */
export function say(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 0) return "No signal. Try again in a moment.";
    if (err.status === 401) return "Your sign-in has lapsed. Sign in again to carry on.";
    if (err.status >= 500) return "The office system is not answering. Try again in a moment.";
    return err.message.charAt(0).toUpperCase() + err.message.slice(1);
  }
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}
