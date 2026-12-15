"use client";

import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { useQuery } from "@tanstack/react-query";
import type { Booking } from "@delicate/contracts";
import { useMe } from "@/components/use-me";
import { api } from "@/lib/api";
import { dateTime, rands } from "@/lib/money";
import { StatusBadge } from "@/components/booking/status-badge";

export default function BookingsPage() {
  const me = useMe();
  const account = me.activeAccount;
  const list = useQuery({
    queryKey: ["account", account?.id, "bookings"],
    queryFn: () => api<{ items: Booking[] }>("/v1/account/bookings?limit=50"),
    enabled: !!account,
  });
  if (!account) return null;
  const items = list.data?.items.filter((b) => !b.status.startsWith("rejected")) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Deliveries"
        title="Bookings"
        lede="Every order you have placed, with its drops, service level and total."
        actions={
          <Link href="/portal/book" className="btn btn-primary">
            New booking
          </Link>
        }
      />
      <section className="panel overflow-hidden">
        <ul className="divide-y divide-black/[0.06] text-sm">
          {items.map((b) => (
            <li key={b.id}>
              <Link
                href={`/portal/bookings/${b.id}`}
                className="flex items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-[#FAFAFC] sm:px-6"
              >
                <div>
                  <p className="font-mono font-semibold">{b.reference}</p>
                  <p className="text-xs text-muted">
                    {b.shipments.length} drop{b.shipments.length === 1 ? "" : "s"} ·{" "}
                    {b.serviceLevelCode.replace("_", " ")}
                    {b.slotDate && ` · ${b.slotDate}`} · {dateTime(b.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className="figure font-medium">{rands(b.totalCents)}</span>
                  <StatusBadge status={b.status} />
                </div>
              </Link>
            </li>
          ))}
          {items.length === 0 && <li className="table-empty">No bookings yet.</li>}
        </ul>
      </section>
    </div>
  );
}
