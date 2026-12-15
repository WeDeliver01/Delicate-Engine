"use client";

import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ShipmentStatus } from "@delicate/contracts";
import { api } from "@/lib/api";
import { EMPTY_FILTERS, type ShipmentFilters } from "./filter-bar";
import type { ShipmentRow } from "./shipment-table";

/**
 * One page of the shipment list at a time, with a way forward and a way back.
 *
 * The engine hands out a cursor for the page after this one; going back means remembering the
 * cursors already used, so they are kept as a stack. Any change to the filter starts again
 * from the first page, because a cursor from one filter means nothing under another.
 */
export function useShipmentList({
  base,
  query,
  pageSize,
  keyPrefix,
  enabled = true,
  refetchInterval,
}: {
  /** "/v1/admin" or "/v1/account". */
  base: string;
  /** The filter as a query string, without limit or cursor. */
  query: string;
  pageSize: number;
  keyPrefix: unknown[];
  enabled?: boolean;
  refetchInterval?: number;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const last = useRef(query);
  useEffect(() => {
    if (last.current !== query) {
      last.current = query;
      setCursors([]);
    }
  }, [query]);

  const cursor = cursors[cursors.length - 1];
  const pageQuery = `${query}&limit=${pageSize}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;

  const list = useQuery({
    queryKey: [...keyPrefix, "shipment-search", pageQuery],
    queryFn: () =>
      api<{ items: ShipmentRow[]; nextCursor: string | null }>(
        `${base}/shipment-search?${pageQuery}`,
      ),
    enabled,
    refetchInterval,
    // Keep the rows on screen while the next page loads, rather than flashing an empty table.
    placeholderData: keepPreviousData,
  });

  const counts = useQuery({
    queryKey: [...keyPrefix, "shipment-counts", query],
    queryFn: () => api<Partial<Record<ShipmentStatus, number>>>(`${base}/shipment-counts?${query}`),
    enabled,
    refetchInterval,
  });

  const rows = list.data?.items ?? [];
  const page = cursors.length;
  const start = page * pageSize + (rows.length ? 1 : 0);
  // The counts ignore the status filter (so every tab can show its own), so the total for
  // the list is the sum of the statuses actually selected, or of all of them.
  const statusFilter = new URLSearchParams(query).getAll("status") as ShipmentStatus[];
  const total = Object.entries(counts.data ?? {})
    .filter(([s]) => !statusFilter.length || statusFilter.includes(s as ShipmentStatus))
    .reduce((a, [, n]) => a + (n ?? 0), 0);

  return {
    list,
    counts,
    rows,
    total: counts.data ? total : null,
    pager: {
      start,
      end: page * pageSize + rows.length,
      total: counts.data ? total : null,
      hasPrevious: page > 0,
      hasNext: !!list.data?.nextCursor,
      busy: list.isFetching,
      previous: () => setCursors((c) => c.slice(0, -1)),
      next: () => {
        const n = list.data?.nextCursor;
        if (n) setCursors((c) => [...c, n]);
      },
    },
  };
}

export type Pager = ReturnType<typeof useShipmentList>["pager"];

/**
 * The filter lives in the address bar, so opening a shipment and pressing back lands on the
 * same list, and a filtered view can be sent to a colleague as a link.
 */
export function readFiltersFromUrl(fallback: ShipmentFilters): ShipmentFilters {
  if (typeof window === "undefined") return fallback;
  const raw = new URLSearchParams(window.location.search).get("f");
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<ShipmentFilters>;
    return { ...EMPTY_FILTERS, ...parsed };
  } catch {
    return fallback;
  }
}

export function writeFiltersToUrl(filters: ShipmentFilters, initial: ShipmentFilters) {
  const url = new URL(window.location.href);
  if (JSON.stringify(filters) === JSON.stringify(initial)) url.searchParams.delete("f");
  else url.searchParams.set("f", JSON.stringify(filters));
  // Anything the page was opened with (a dashboard tile's status, say) is now held in `f`.
  for (const k of ["status", "period", "from", "to"]) url.searchParams.delete(k);
  window.history.replaceState(window.history.state, "", url.toString());
  // Remembered for the "back to the list" link on a shipment, which is reached by a click and
  // so cannot rely on the browser's back button having the list behind it.
  try {
    sessionStorage.setItem(`delicate.list:${url.pathname}`, url.pathname + url.search);
  } catch {
    // Storage can be switched off; the link then goes to the unfiltered list.
  }
}

/** The list as it was last left, filters and all, or the plain list if there is none. */
export function lastListHref(path: string): string {
  try {
    return sessionStorage.getItem(`delicate.list:${path}`) ?? path;
  } catch {
    return path;
  }
}
