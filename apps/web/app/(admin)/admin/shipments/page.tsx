"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CatalogResponse } from "@delicate/contracts";
import { api } from "@/lib/api";
import {
  EMPTY_FILTERS,
  ShipmentFilterBar,
  ShipmentViews,
  filtersToQuery,
  useDebounced,
  type ShipmentFilters,
} from "@/components/shipments/filter-bar";
import { ShipmentTable, TablePager } from "@/components/shipments/shipment-table";
import {
  readFiltersFromUrl,
  useShipmentList,
  writeFiltersToUrl,
} from "@/components/shipments/use-shipment-list";
import { PageHeader } from "@/components/ui";
import { useMe } from "@/components/use-me";

/**
 * The operations board.
 *
 * Same filter bar and table as the customer sees, because they are looking at the same objects
 * and two implementations would drift.
 *
 * Opens on everything, soonest first. It used to open on today, which meant a dispatcher with
 * a week of work ahead of them was greeted by an empty page -- and nothing booked for next
 * month was visible anywhere without knowing to go looking for it.
 */
export default function AdminShipmentsPage() {
  const me = useMe();
  // Who may move a parcel to another driver: the two roles that run the day.
  const role = me.data?.user.platformRole;
  const canAssign = role === "super_admin" || role === "dispatcher";
  // The filter is read from the address bar once, after the page has mounted, so a shipment
  // opened from this list and closed again lands back on the same list.
  const [filters, setFilters] = useState<ShipmentFilters>({ ...EMPTY_FILTERS });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setFilters(readFiltersFromUrl({ ...EMPTY_FILTERS }));
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) writeFiltersToUrl(filters, EMPTY_FILTERS);
  }, [filters, ready]);

  const debouncedSearch = useDebounced(filters.search);
  const query = useMemo(
    () => filtersToQuery({ ...filters, search: debouncedSearch }),
    [filters, debouncedSearch],
  );

  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogResponse>("/v1/public/catalog", { account: null }),
  });

  const { list, rows, total, pager } = useShipmentList({
    base: "/v1/admin",
    query,
    pageSize: 100,
    keyPrefix: ["admin"],
    enabled: ready,
    refetchInterval: 60_000,
  });

  const pending = useQuery({
    queryKey: ["admin", "changes", "pending-count"],
    queryFn: () => api<{ count: number }>("/v1/admin/changes/pending-count"),
    refetchInterval: 60_000,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="All shipments"
        lede={
          total === null
            ? "Every parcel on every account. Click a row to open it."
            : `${total} ${total === 1 ? "shipment matches" : "shipments match"}. Click a row to open it.`
        }
        actions={
          !!pending.data?.count && (
            <Link href="/admin/changes" className="chip chip-warn">
              {pending.data.count} change{pending.data.count === 1 ? "" : "s"} to approve
            </Link>
          )
        }
      />

      <ShipmentViews value={filters} onChange={setFilters} scope="admin" />

      <ShipmentFilterBar
        value={filters}
        onChange={setFilters}
        scope="admin"
        serviceLevels={catalog.data?.serviceLevels.map((s) => ({ code: s.code, name: s.name }))}
      />

      <ShipmentTable
        rows={rows}
        loading={!ready || list.isLoading}
        hrefBase="/admin/shipments"
        bookingHrefBase="/admin/bookings"
        showAccount
        canAssign={canAssign}
        emptyMessage="Nothing matches. Widen the period or clear a filter."
        footer={<TablePager {...pager} />}
      />
    </div>
  );
}
