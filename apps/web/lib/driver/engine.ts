"use client";

import { api, ApiRequestError } from "@/lib/api";
import { signInOutOfReach } from "@/lib/session";

/** Long enough for a slow mast; short enough that the saved day appears while it still helps. */
const ANSWER_MS = 12_000;

const noSignal = () =>
  new ApiRequestError({
    statusCode: 0,
    code: "network_error",
    message: "the engine did not answer in time",
  });

/**
 * The site's `api`, for somebody who is often in a basement.
 *
 * A bad signal is worse than none: a request is accepted and then never answered, and a browser
 * will wait minutes for it. Past the limit this says "no signal", which every driver screen
 * already knows how to carry on from.
 *
 * It also keeps a driver from being signed out by a bad signal. The sign-in is renewed every
 * hour, and when that renewal cannot get through, the request would go out with no sign-in at
 * all and be refused, as though they had none.
 */
export async function engine<T>(
  path: string,
  { json, waitMs = ANSWER_MS }: { json?: unknown; waitMs?: number } = {},
): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(noSignal());
      abort.abort();
    }, waitMs);
  });
  const answer = async () => {
    if (await signInOutOfReach()) throw noSignal();
    return api<T>(path, {
      method: json === undefined ? "GET" : "POST",
      json,
      signal: abort.signal,
      account: null,
    });
  };
  try {
    return await Promise.race([answer(), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}
