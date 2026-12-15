"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import type { ShipmentStatus } from "@delicate/contracts";
import { useMe } from "@/components/use-me";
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
import type { PeriodKey } from "@delicate/contracts";

export default function PortalShipmentsPage() {
  return (
    <Suspense fallback={null}>
      <Shipments />
    </Suspense>
  );
}

function Shipments() {
  const me = useMe();
  const params = useSearchParams();

  // The dashboard tiles link here with a status or period in the address; a list the person
  // narrowed themselves comes back as `f`, so pressing back from a delivery restores it.
  const [initial] = useState<ShipmentFilters>(() => ({ ...EMPTY_FILTERS, sort: "slot_desc" }));
  const [filters, setFilters] = useState<ShipmentFilters>(() => {
    const status = params.getAll("status") as ShipmentStatus[];
    const period = (params.get("period") as PeriodKey | null) ?? null;
    const seeded: ShipmentFilters = {
      ...initial,
      status,
      period: period
        ? { key: period, from: params.get("from"), to: params.get("to") }
        : initial.period,
    };
    return readFiltersFromUrl(seeded);
  });
  useEffect(() => writeFiltersToUrl(filters, initial), [filters, initial]);

  const debouncedSearch = useDebounced(filters.search);
  const query = useMemo(
    () => filtersToQuery({ ...filters, search: debouncedSearch }),
    [filters, debouncedSearch],
  );

  const { list, rows, total, pager } = useShipmentList({
    base: "/v1/account",
    query,
    pageSize: 50,
    keyPrefix: ["account", me.activeAccount?.id],
    enabled: !!me.activeAccount,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Deliveries"
        title="All deliveries"
        lede={
          total === null
            ? `Everything sent by ${me.activeAccount?.name ?? "your account"}.`
            : `${total} ${total === 1 ? "delivery matches" : "deliveries match"}. Click one to see where it is.`
        }
      />

      <ShipmentViews value={filters} onChange={setFilters} scope="portal" />

      <ShipmentFilterBar value={filters} onChange={setFilters} scope="portal" />

      <ShipmentTable
        rows={rows}
        loading={list.isLoading}
        hrefBase="/portal/shipments"
        emptyMessage="No deliveries match these filters. Try widening the period."
        footer={<TablePager {...pager} />}
      />
    </div>
  );
}
