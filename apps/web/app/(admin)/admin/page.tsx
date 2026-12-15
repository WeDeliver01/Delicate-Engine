"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BOARD_EXCEPTION_LABELS,
  BOARD_LANE_LABELS,
  type BoardDriver,
  type BoardExceptionKind,
  type DispatchBoard,
  type HealthResponse,
  type ShipmentStatus,
  type SystemEventStats,
  type TreasuryDashboard,
} from "@delicate/contracts";
import { api } from "@/lib/api";
import { minutesToClock, rands } from "@/lib/money";
import { useMe } from "@/components/use-me";
import { periodRange } from "@/components/shell/period-picker";
import { useShortcutLabel } from "@/components/shell/command-palette";
import { Chip, Stat } from "@/components/ui";

/** The figures the reports page shows, for one day: earned on settled deliveries only. */
interface Overview {
  deliveries: number;
  failed: number;
  bookings: number;
  revenueCents: number;
  marginCents: number;
  averageOrderCents: number;
}

const ON_THE_ROAD = ["collected", "in_transit", "out_for_delivery"] as const;
const WAITING = ["booked", "assigned"] as const;

/**
 * The Command Centre: what the person running the day opens first.
 *
 * It answers, in order: how much work is there today, how far along is it, what needs a person
 * now, who is driving, and how the money is doing. The engine's own health used to be the
 * whole of this page; it is still here, at the bottom, because it is the thing you look at
 * when something else on the page looks wrong.
 *
 * Every number comes from the engine. Nothing is added up here that the engine did not count,
 * and the money figure is what settled deliveries earned, never what customers topped up.
 */
export default function CommandCentre() {
  const me = useMe();
  const shortcut = useShortcutLabel();
  const role = me.data?.user.platformRole;
  const runsTheDay = role === "super_admin" || role === "dispatcher";
  const seesMoney = role === "super_admin" || role === "finance";
  const today = periodRange({ key: "today", from: null, to: null });

  const board = useQuery({
    queryKey: ["admin", "board", "command-centre"],
    queryFn: () => api<DispatchBoard>("/v1/admin/dispatch/board"),
    enabled: runsTheDay,
    refetchInterval: 30_000,
  });
  // Every staff role may count shipments, so the headline figures work for finance too.
  const counts = useQuery({
    queryKey: ["admin", "shipment-counts", "today", today.from],
    queryFn: () =>
      api<Partial<Record<ShipmentStatus, number>>>(
        `/v1/admin/shipment-counts?dateType=slot&period=today&from=${today.from}&to=${today.to}`,
      ),
    enabled: !!role,
    refetchInterval: 60_000,
  });
  const pending = useQuery({
    queryKey: ["admin", "changes", "pending-count"],
    queryFn: () => api<{ count: number }>("/v1/admin/changes/pending-count"),
    enabled: !!role,
    refetchInterval: 60_000,
  });
  const earned = useQuery({
    queryKey: ["admin", "analytics", "overview", "today", today.from],
    queryFn: () => api<Overview>(`/v1/admin/analytics/overview?from=${today.from}&to=${today.to}`),
    enabled: !!role,
    refetchInterval: 120_000,
  });
  const treasury = useQuery({
    queryKey: ["admin", "treasury", "dashboard"],
    queryFn: () => api<TreasuryDashboard>("/v1/admin/treasury/dashboard"),
    enabled: seesMoney,
  });
  const health = useQuery({
    queryKey: ["healthz"],
    queryFn: () => api<HealthResponse>("/healthz"),
    refetchInterval: 30_000,
  });
  const outbox = useQuery({
    queryKey: ["admin", "outbox", "stats"],
    queryFn: () => api<Record<string, number>>("/v1/admin/outbox/stats"),
    enabled: role === "super_admin",
    refetchInterval: 30_000,
  });
  const events = useQuery({
    queryKey: ["admin", "system-events", "stats", "overview"],
    queryFn: () => api<SystemEventStats>("/v1/admin/system-events/stats?hours=24"),
    enabled: role === "super_admin",
    refetchInterval: 60_000,
  });

  const c = counts.data ?? {};
  const sum = (keys: readonly ShipmentStatus[]) => keys.reduce((a, k) => a + (c[k] ?? 0), 0);
  const total = Object.entries(c)
    .filter(([k]) => k !== "cancelled")
    .reduce((a, [, n]) => a + (n ?? 0), 0);
  const b = board.data;
  const flagged = b ? b.cards.filter((card) => card.exceptions.length > 0).length : null;
  const exceptions = (Object.entries(b?.exceptionCounts ?? {}) as [BoardExceptionKind, number][])
    .filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1]);

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = me.data?.user.fullName?.split(" ")[0];
  const engineOk = health.data?.status === "ok";

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow mb-1.5">
            {now.toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1 className="page-title">
            {greeting}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="lede mt-1.5">Where today&apos;s deliveries stand, and what needs you.</p>
        </div>
        <Link
          href="#system-health"
          className="inline-flex items-center gap-2 rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-[12.5px] font-medium text-subtle shadow-[0_1px_2px_rgb(10_10_10/0.04)]"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              health.isLoading ? "bg-black/20" : engineOk ? "bg-[#1B7F4B]" : "bg-[#C13B73]"
            }`}
          />
          {health.isLoading
            ? "Checking the engine"
            : engineOk
              ? "All systems operational"
              : "The engine needs a look"}
        </Link>
      </header>

      {/* ── Today's work ──────────────────────────────────────────────── */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          label="Today's deliveries"
          value={counts.isLoading ? "…" : total}
          hint={`${sum(WAITING)} still to be collected`}
        />
        <Stat
          label="On the road"
          value={counts.isLoading ? "…" : sum(ON_THE_ROAD)}
          hint="Collected and with a driver"
        />
        <Stat
          label="Delivered"
          value={counts.isLoading ? "…" : (c.delivered ?? 0)}
          hint={
            total ? `${Math.round(((c.delivered ?? 0) / total) * 100)}% of today` : "Nothing yet"
          }
          tone={c.delivered ? "good" : undefined}
        />
        <Stat
          label="Needs attention"
          value={flagged ?? (counts.isLoading ? "…" : (c.failed ?? 0))}
          hint={flagged === null ? "Failed today" : "Shipments with an exception"}
          tone={(flagged ?? c.failed ?? 0) > 0 ? "warn" : undefined}
        />
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        {/* ── What needs a person ─────────────────────────────────────── */}
        <section className="panel overflow-hidden xl:col-span-2">
          <PanelHead
            title="Needs attention"
            note="Everything here is waiting on a decision from us."
            action={
              runsTheDay ? (
                <Link href="/admin/dispatch" className="btn btn-secondary btn-sm">
                  Open dispatch
                </Link>
              ) : null
            }
          />
          <ul className="divide-y divide-black/[0.05]">
            {!!pending.data?.count && (
              <AttentionRow
                href="/admin/changes"
                icon="edit_note"
                label="Change requests to approve"
                detail="A customer asked to change a booking"
                count={pending.data.count}
              />
            )}
            {exceptions.map(([kind, n]) => (
              <AttentionRow
                key={kind}
                href={`/admin/dispatch?only=${kind}`}
                icon={EXCEPTION_ICONS[kind]}
                label={BOARD_EXCEPTION_LABELS[kind]}
                detail={EXCEPTION_DETAIL[kind]}
                count={n}
              />
            ))}
            {!runsTheDay && !!c.failed && (
              <AttentionRow
                href="/admin/shipments"
                icon="report"
                label="Failed deliveries"
                detail="Attempted today and not delivered"
                count={c.failed}
              />
            )}
            {!pending.data?.count && exceptions.length === 0 && !(!runsTheDay && c.failed) && (
              <li className="flex items-center gap-3 px-5 py-6 text-sm text-subtle sm:px-6">
                <span className="material-symbols-outlined icon-fill text-[20px] text-[#1B7F4B]">
                  check_circle
                </span>
                {board.isLoading || pending.isLoading
                  ? "Checking…"
                  : "Nothing is waiting on us. Every delivery is where it should be."}
              </li>
            )}
          </ul>
        </section>

        {/* ── Quick actions ───────────────────────────────────────────── */}
        <section className="panel p-5 sm:p-6">
          <h2 className="section-title">Quick actions</h2>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {role === "super_admin" && (
              <QuickAction href="/admin/book" icon="add_box" label="Create a booking" />
            )}
            {runsTheDay && (
              <QuickAction href="/admin/dispatch" icon="dashboard" label="Open dispatch" />
            )}
            <QuickAction href="/admin/shipments" icon="search" label="Find a shipment" />
            {runsTheDay && <QuickAction href="/admin/live" icon="my_location" label="Live map" />}
            {seesMoney && (
              <QuickAction href="/admin/finance" icon="savings" label="Finance overview" />
            )}
            <QuickAction href="/admin/accounts" icon="apartment" label="Customers" />
          </div>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-muted">
            Search anything with <kbd className="kbd">{shortcut}</kbd> or{" "}
            <kbd className="kbd">/</kbd>
          </p>
        </section>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        {/* ── Drivers ─────────────────────────────────────────────────── */}
        {runsTheDay && (
          <section className="panel overflow-hidden xl:col-span-2">
            <PanelHead
              title="Drivers"
              note={b ? driverSummary(b.drivers) : "Loading the day…"}
              action={
                <Link href="/admin/live" className="btn btn-secondary btn-sm">
                  Live map
                </Link>
              }
            />
            {b && b.drivers.length === 0 && (
              <p className="px-5 py-6 text-sm text-subtle sm:px-6">
                No drivers on the roster yet.{" "}
                <Link href="/admin/drivers" className="link-quiet">
                  Add one
                </Link>
              </p>
            )}
            <ul className="divide-y divide-black/[0.05]">
              {b?.drivers
                .slice()
                .sort((x, y) => ACTIVITY_ORDER[x.activity] - ACTIVITY_ORDER[y.activity])
                .slice(0, 6)
                .map((d) => (
                  <li key={d.driverId} className="flex items-center gap-4 px-5 py-3 sm:px-6">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-canvas text-[12px] font-semibold text-ink">
                      {d.name
                        .split(" ")
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join("")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{d.name}</p>
                      <p className="truncate text-xs text-muted">
                        {d.currentStop
                          ? `${d.currentStop.kind === "collection" ? "Collecting at" : "Delivering to"} ${d.currentStop.address}`
                          : (d.vehicleRegistration ?? "No vehicle on record")}
                      </p>
                    </div>
                    {d.progress && (
                      <div className="hidden w-32 sm:block">
                        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06]">
                          <div
                            className="h-full rounded-full bg-brand-pink"
                            style={{
                              width: `${d.progress.total ? Math.round((d.progress.done / d.progress.total) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        <p className="figure mt-1 text-[11px] text-muted">
                          {d.progress.done} of {d.progress.total} stops
                        </p>
                      </div>
                    )}
                    <Chip tone={ACTIVITY_TONE[d.activity]}>{ACTIVITY_LABELS[d.activity]}</Chip>
                  </li>
                ))}
            </ul>
          </section>
        )}

        {/* ── Money today ─────────────────────────────────────────────── */}
        <section className={`panel p-5 sm:p-6 ${runsTheDay ? "" : "xl:col-span-3"}`}>
          <div className="flex items-start justify-between gap-3">
            <h2 className="section-title">Earned today</h2>
            {seesMoney && (
              <Link href="/admin/reports" className="link-quiet text-xs">
                Reports
              </Link>
            )}
          </div>
          {earned.error ? (
            <p className="mt-3 text-sm text-muted">Not available for your role.</p>
          ) : (
            <>
              <p className="figure mt-3 text-[30px] font-semibold leading-none tracking-[-0.03em] text-ink">
                {earned.data ? rands(earned.data.revenueCents) : "…"}
              </p>
              <p className="mt-2 text-xs text-muted">
                From {earned.data?.deliveries ?? 0} settled{" "}
                {earned.data?.deliveries === 1 ? "delivery" : "deliveries"}. Wallet top-ups are
                customer money until a delivery settles, so they are not counted here.
              </p>
              <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-black/[0.06] pt-4 text-sm">
                <Mini k="Margin" v={earned.data ? rands(earned.data.marginCents) : "…"} />
                <Mini
                  k="Average order"
                  v={earned.data ? rands(earned.data.averageOrderCents) : "…"}
                />
                {seesMoney && treasury.data && (
                  <>
                    <Mini k="Operating cash" v={rands(treasury.data.availableOperatingCashCents)} />
                    <Mini
                      k="Obligations funded"
                      v={`${Math.round((treasury.data.projectedCoverageBps ?? 0) / 100)}%`}
                    />
                  </>
                )}
              </dl>
            </>
          )}
        </section>
      </div>

      {/* ── Recent movement ─────────────────────────────────────────────── */}
      {runsTheDay && b && b.cards.length > 0 && (
        <section className="panel overflow-hidden">
          <PanelHead
            title="Latest movement"
            note="The shipments that changed most recently today."
            action={
              <Link href="/admin/shipments" className="btn btn-secondary btn-sm">
                All shipments
              </Link>
            }
          />
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Waybill</th>
                  <th>Customer</th>
                  <th>Deliver to</th>
                  <th>Driver</th>
                  <th>Window</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {b.cards
                  .slice()
                  .sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))
                  .slice(0, 6)
                  .map((card) => (
                    <tr key={card.shipmentId}>
                      <td>
                        <Link
                          href={`/admin/shipments/${card.shipmentId}`}
                          className="font-mono text-[13px] font-medium text-ink hover:text-brand-pink"
                        >
                          {card.waybill}
                        </Link>
                      </td>
                      <td className="max-w-48 truncate">{card.accountName}</td>
                      <td className="max-w-56 truncate text-subtle">
                        {card.delivery.address.suburb ??
                          card.delivery.address.line1 ??
                          card.delivery.address.formatted}
                      </td>
                      <td className="text-subtle">{card.driverName ?? "Unassigned"}</td>
                      <td className="figure text-subtle">
                        {card.window?.startMinute != null && card.window.endMinute != null
                          ? `${minutesToClock(card.window.startMinute)} to ${minutesToClock(card.window.endMinute)}`
                          : (card.slotWindowKey ?? "Any time")}
                      </td>
                      <td>
                        <Chip tone={card.exceptions.length ? "warn" : LANE_TONE[card.lane]}>
                          {BOARD_LANE_LABELS[card.lane]}
                        </Chip>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── The engine, last ──────────────────────────────────────────── */}
      <section id="system-health" className="scroll-mt-24">
        <h2 className="label-mini mb-3">System health</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <HealthTile
            label="Engine"
            value={health.data ? (engineOk ? "Operational" : health.data.status) : "…"}
            hint={health.data ? `Version ${health.data.version}` : undefined}
            ok={health.data ? engineOk : undefined}
          />
          <HealthTile
            label="Database"
            value={
              health.data?.checks["database"]
                ? `${health.data.checks["database"].latencyMs ?? "?"} ms`
                : "…"
            }
            hint={health.data?.checks["database"]?.status}
            ok={health.data ? health.data.checks["database"]?.status === "ok" : undefined}
          />
          <HealthTile
            label="Outbox"
            value={
              role !== "super_admin"
                ? "Super admin only"
                : outbox.data
                  ? `${outbox.data["pending"] ?? 0} queued`
                  : "…"
            }
            hint={
              outbox.data
                ? `${(outbox.data["failed"] ?? 0) + (outbox.data["dead"] ?? 0)} failed or dead`
                : undefined
            }
            ok={
              outbox.data
                ? (outbox.data["failed"] ?? 0) + (outbox.data["dead"] ?? 0) === 0
                : undefined
            }
            href={role === "super_admin" ? "/admin/outbox" : undefined}
          />
          <HealthTile
            label="Errors, last 24h"
            value={
              role !== "super_admin"
                ? "Super admin only"
                : events.data
                  ? String(events.data.errors)
                  : "…"
            }
            hint={
              events.data?.categories[0]
                ? `Mostly ${events.data.categories[0].category}`
                : events.data
                  ? `${events.data.warnings} warnings`
                  : undefined
            }
            ok={events.data ? events.data.errors === 0 : undefined}
            href={role === "super_admin" ? "/admin/system-events" : undefined}
          />
        </div>
        {health.data && (
          <p className="mt-3 text-xs text-muted">
            Up for {Math.round(health.data.uptimeSeconds / 60)} minutes.
          </p>
        )}
      </section>
    </div>
  );
}

const EXCEPTION_ICONS: Record<BoardExceptionKind, string> = {
  behind_schedule: "schedule",
  overdue: "event_busy",
  failed_attempt: "report",
  no_driver: "person_off",
  changed_after_assignment: "sync_problem",
  change_awaiting_decision: "edit_note",
};

const EXCEPTION_DETAIL: Record<BoardExceptionKind, string> = {
  behind_schedule: "Past the window it is working to",
  overdue: "Booked for a day already gone",
  failed_attempt: "Someone has to decide what happens next",
  no_driver: "Today's work with nobody on it",
  changed_after_assignment: "The driver may have the old details",
  change_awaiting_decision: "A customer is waiting on a ruling",
};

const ACTIVITY_ORDER: Record<BoardDriver["activity"], number> = {
  working: 0,
  ready: 1,
  planned: 2,
  available: 3,
  finished: 4,
  no_shift: 5,
};

const ACTIVITY_TONE = {
  working: "good",
  ready: "info",
  planned: "neutral",
  available: "outline",
  no_shift: "outline",
  finished: "outline",
} as const;

const ACTIVITY_LABELS = {
  working: "On route",
  ready: "Ready",
  planned: "Planning",
  available: "Available",
  no_shift: "No shift",
  finished: "Finished",
} as const;

const LANE_TONE: Record<string, "neutral" | "good" | "info" | "bad" | "outline"> = {
  unassigned: "outline",
  awaiting_driver: "neutral",
  en_route_collection: "info",
  collected: "info",
  in_transit: "info",
  out_for_delivery: "info",
  on_hold: "neutral",
  delivered: "good",
  failed: "bad",
  returned_to_sender: "neutral",
};

function driverSummary(drivers: BoardDriver[]): string {
  const n = (a: BoardDriver["activity"][]) => drivers.filter((d) => a.includes(d.activity)).length;
  return `${n(["working"])} on route · ${n(["ready", "planned"])} getting ready · ${n(["available"])} available · ${n(["no_shift", "finished"])} off`;
}

function PanelHead({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-black/[0.06] px-5 py-4 sm:px-6">
      <div className="min-w-0">
        <h2 className="section-title">{title}</h2>
        {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
      </div>
      {action}
    </div>
  );
}

function AttentionRow({
  href,
  icon,
  label,
  detail,
  count,
}: {
  href: string;
  icon: string;
  label: string;
  detail: string;
  count: number;
}) {
  return (
    <li>
      <Link
        href={href}
        className="group flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-[#FAFAFC] sm:px-6"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#FCEEF4] text-brand-pink">
          <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
            {icon}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{label}</span>
          <span className="block truncate text-xs text-muted">{detail}</span>
        </span>
        <span className="figure text-lg font-semibold text-ink">{count}</span>
        <span
          className="material-symbols-outlined text-[18px] text-muted transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        >
          chevron_right
        </span>
      </Link>
    </li>
  );
}

function QuickAction({ href, icon, label }: { href: string; icon: string; label: string }) {
  return (
    <Link
      href={href}
      className="group flex flex-col gap-3 rounded-xl border border-black/[0.07] bg-white p-3.5 text-[13px] font-medium text-ink transition-all hover:-translate-y-px hover:border-black/[0.12] hover:shadow-ambient"
    >
      <span
        className="material-symbols-outlined text-[20px] text-muted transition-colors group-hover:text-brand-pink"
        aria-hidden="true"
      >
        {icon}
      </span>
      {label}
    </Link>
  );
}

function Mini({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="figure mt-0.5 font-medium text-ink">{v}</dd>
    </div>
  );
}

function HealthTile({
  label,
  value,
  hint,
  ok,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  ok?: boolean;
  href?: string;
}) {
  const body = (
    <>
      <p className="flex items-center gap-2 text-[13px] font-medium text-muted">
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            ok === undefined ? "bg-black/20" : ok ? "bg-[#1B7F4B]" : "bg-[#C13B73]"
          }`}
        />
        {label}
      </p>
      <p className="mt-1.5 text-[15px] font-semibold text-ink">{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="panel block p-4 transition-shadow hover:shadow-ambient-hover">
      {body}
    </Link>
  ) : (
    <div className="panel p-4">{body}</div>
  );
}
