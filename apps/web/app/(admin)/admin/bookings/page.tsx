"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Booking, BookingStatus } from "@delicate/contracts";
import { api } from "@/lib/api";
import { dateTime, rands } from "@/lib/money";
import { StatusBadge } from "@/components/booking/status-badge";
import { PageHeader } from "@/components/ui";

const STATUSES: BookingStatus[] = [
  "confirmed",
  "in_progress",
  "completed",
  "cancelled",
  "rejected_insufficient_funds",
  "rejected_slot_unavailable",
  "rejected_quote_expired",
];

export default function AdminBookings() {
  const [status, setStatus] = useState<BookingStatus | "">("");
  const list = useQuery({
    queryKey: ["admin", "bookings", status],
    queryFn: () =>
      api<{ items: Booking[] }>(`/v1/admin/bookings?limit=100${status ? `&status=${status}` : ""}`),
    refetchInterval: 15_000,
  });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Bookings"
        lede="Every order placed, by customers and by the office, with the drops it carries."
      />
      <section className="panel">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <h2 className="section-title">All bookings</h2>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as BookingStatus | "")}
            className="input w-auto"
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s[0]!.toUpperCase() + s.slice(1).replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted">
            Rejected rows are demand we could not serve. Watch them.
          </span>
        </div>
        <table className="table-base">
          <thead>
            <tr>
              <th>Reference</th>
              <th>Placed</th>
              <th>Service</th>
              <th>Slot</th>
              <th>Drops</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {list.data?.items.map((b) => (
              <tr key={b.id}>
                <td className="font-mono">
                  <Link href={`/admin/bookings/${b.id}`} className="hover:underline">
                    {b.reference}
                  </Link>
                  {b.customerReference && (
                    <span className="block truncate font-sans text-xs text-muted">
                      {b.customerReference}
                    </span>
                  )}
                </td>
                <td>{dateTime(b.createdAt)}</td>
                <td>{b.serviceLevelCode.replace("_", " ")}</td>
                <td>{b.slotDate ? `${b.slotDate} · ${b.slotWindowKey}` : "-"}</td>
                <td>
                  {b.shipments.length === 0
                    ? "-"
                    : b.shipments.map((s, i) => (
                        <span key={s.id}>
                          {i > 0 && ", "}
                          <Link
                            href={`/admin/shipments/${s.id}`}
                            className="font-mono hover:underline"
                          >
                            {s.waybill}
                          </Link>
                        </span>
                      ))}
                </td>
                <td className="figure">{rands(b.totalCents)}</td>
                <td>
                  <StatusBadge status={b.status} />
                  {b.rejectionReason && (
                    <div className="text-xs text-muted">{b.rejectionReason}</div>
                  )}
                </td>
              </tr>
            ))}
            {list.data?.items.length === 0 && (
              <tr>
                <td colSpan={7} className="table-empty">
                  No bookings.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
