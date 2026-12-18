"use client";

import { useQuery } from "@tanstack/react-query";
import type { DriverDay } from "@delicate/contracts";
import type { ApiRequestError } from "@/lib/api";
import { engine } from "@/lib/driver/engine";
import type { DriverMe } from "@/lib/driver/snapshot";

export const DRIVER_KEY = ["driver"] as const;

/** How often the list re-reads itself while the page is on the screen. */
const REFRESH_MS = 20_000;

export function useDriverMe() {
  return useQuery<DriverMe, ApiRequestError>({
    queryKey: [...DRIVER_KEY, "me"],
    queryFn: () => engine<DriverMe>("/v1/driver/me"),
    // Opened with no signal, this is what notices the signal coming back.
    refetchInterval: (query) => (query.state.status === "error" ? REFRESH_MS : 5 * 60_000),
  });
}

export function useDriverDay(enabled: boolean) {
  return useQuery<DriverDay, ApiRequestError>({
    queryKey: [...DRIVER_KEY, "day"],
    queryFn: () => engine<DriverDay>("/v1/driver/day"),
    refetchInterval: REFRESH_MS,
    enabled,
  });
}
