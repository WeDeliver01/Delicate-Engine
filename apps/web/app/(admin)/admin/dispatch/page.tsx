"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BOARD_EXCEPTION_LABELS,
  BOARD_LANE_LABELS,
  BoardLane,
  SHIPMENT_STATUS_LABELS,
  OFFICE_TRANSITIONS,
  type AssignmentRecommendation,
  type BoardCard,
  type BoardDriver,
  type BoardExceptionKind,
  type DispatchBoard,
  type ShipmentStatus,
} from "@delicate/contracts";
import { api, ApiRequestError } from "@/lib/api";
import { minutesToClock, rands } from "@/lib/money";
import { Chip, Empty, PageHeader, Panel } from "@/components/ui";

/**
 * Left to right is the order work actually moves through the day. Taken off the contract so
 * that adding a lane adds a column, rather than adding a lane no dispatcher can see.
 */
const LANES: BoardLane[] = BoardLane.options;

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

/**
 * The dispatch board: one screen that runs the day.
 *
 * Lanes are columns because that is the shape of the question a dispatcher asks all morning —
 * what has not moved yet. Exceptions are not a lane: a late shipment is still in transit, and
 * moving its card into a bin marked "exception" loses the one fact needed to act on it. So the
 * card is marked where it stands, and the filter above narrows to them.
 */
export default function DispatchBoardPage() {
  const qc = useQueryClient();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [only, setOnly] = useState<BoardExceptionKind | null>(null);
  const [search, setSearch] = useState("");
  /** "" is everyone, NO_DRIVER is cards nobody has yet, anything else is a driver id. */
  const [driver, setDriver] = useState("");
  const [showFinished, setShowFinished] = useState(false);
  // Links can open the board on a day (?date=), narrowed to one kind of exception (?only=) or
  // to one driver (?driver=), as the Command Centre's rows do.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const kind = params.get("only");
    if (kind && kind in BOARD_EXCEPTION_LABELS) setOnly(kind as BoardExceptionKind);
    const day = params.get("date");
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) setDate(day);
    const who = params.get("driver");
    if (who) setDriver(who);
  }, []);
  const [open, setOpen] = useState<BoardCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: unknown) => setError(e instanceof ApiRequestError ? e.message : String(e));

  const board = useQuery({
    queryKey: ["admin", "board", date],
    queryFn: () => api<DispatchBoard>(`/v1/admin/dispatch/board?date=${date}`),
    refetchInterval: 15_000,
  });

  const b = board.data;
  const all = b?.cards ?? [];
  const needle = search.trim().toLowerCase();
  const cards = all.filter(
    (c) =>
      (!only || c.exceptions.includes(only)) &&
      (driver === "" || (driver === NO_DRIVER ? c.driverId === null : c.driverId === driver)) &&
      (!needle || haystack(c).includes(needle)),
  );
  const narrowed = cards.length !== all.length;
  const exceptions = Object.entries(b?.exceptionCounts ?? {}).filter(([, n]) => n > 0) as [
    BoardExceptionKind,
    number,
  ][];
  const lanes = LANES.filter((l) => showFinished || !FINISHED.includes(l));
  const finishedCount = FINISHED.reduce((n, l) => n + (b?.laneCounts[l] ?? 0), 0);
  const drivers = b?.drivers ?? [];
  const isToday = date === new Date().toISOString().slice(0, 10);

  const clearFilters = () => {
    setOnly(null);
    setSearch("");
    setDriver("");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="Dispatch board"
        lede={`${
          isToday
            ? "Today"
            : new Date(`${date}T12:00:00`).toLocaleDateString("en-ZA", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })
        }, by where each delivery has got to. Cards carry what needs a person; nothing is hidden in a bin.`}
        actions={
          <>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input w-auto"
              aria-label="Board date"
            />
            <Link href="/admin/live" className="btn btn-secondary">
              Live map
            </Link>
          </>
        }
      />

      {error && <p className="alert-error">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[16rem] flex-1 sm:max-w-sm">
          <span className="sr-only">Find a card</span>
          <span
            className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-muted"
            aria-hidden="true"
          >
            search
          </span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Waybill, booking, customer, suburb or recipient"
            className="input pl-8"
          />
        </label>
        <select
          value={driver}
          onChange={(e) => setDriver(e.target.value)}
          className="input w-auto"
          aria-label="Driver"
        >
          <option value="">All drivers</option>
          <option value={NO_DRIVER}>No driver yet</option>
          {drivers.map((d) => (
            <option key={d.driverId} value={d.driverId}>
              {d.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setShowFinished(!showFinished)}
          aria-pressed={showFinished}
          className={`btn btn-sm ${showFinished ? "btn-primary" : "btn-secondary"}`}
        >
          {showFinished ? "Hide finished" : `Show finished · ${finishedCount}`}
        </button>
        <span className="ml-auto text-xs text-muted">
          {narrowed ? (
            <>
              {cards.length} of {all.length} cards ·{" "}
              <button type="button" onClick={clearFilters} className="link-quiet">
                clear filters
              </button>
            </>
          ) : (
            `${all.length} card${all.length === 1 ? "" : "s"}`
          )}
          {b && <> · as of {minutesToClock(b.nowMinute)}</>}
        </span>
      </div>

      {exceptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="label-mini">Needs a person</span>
          {exceptions.map(([kind, n]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={only === kind}
              onClick={() => setOnly(only === kind ? null : kind)}
              className={`chip ${only === kind ? "chip-bad" : "chip-outline"}`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                {EXCEPTION_ICON[kind]}
              </span>
              {BOARD_EXCEPTION_LABELS[kind]} · {n}
            </button>
          ))}
        </div>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_18rem]">
        <div className="min-w-0 overflow-x-auto pb-2">
          <div className="flex gap-3">
            {lanes.map((lane) => {
              const mine = cards.filter((c) => c.lane === lane);
              const total = b?.laneCounts[lane] ?? 0;
              // An empty lane keeps its place, so the board's shape never changes, but gives
              // its width to the lanes that have work in them.
              if (!board.isPending && mine.length === 0) {
                return (
                  <section
                    key={lane}
                    aria-label={`${BOARD_LANE_LABELS[lane]}, empty`}
                    className="flex w-10 flex-none flex-col items-center gap-3 rounded-xl bg-black/[0.03] py-3"
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${LANE_DOT[lane]}`}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-medium text-muted [writing-mode:vertical-rl]">
                      {BOARD_LANE_LABELS[lane]}
                    </span>
                    <span className="figure text-xs text-muted">{total}</span>
                  </section>
                );
              }
              return (
                <section
                  key={lane}
                  aria-label={BOARD_LANE_LABELS[lane]}
                  className="flex min-w-[14rem] flex-1 flex-col rounded-xl bg-black/[0.03] p-2"
                >
                  <header className="flex items-center justify-between gap-2 px-1.5 pb-2 pt-1">
                    <h2 className="flex items-center gap-1.5 text-xs font-medium">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${LANE_DOT[lane]}`}
                        aria-hidden="true"
                      />
                      {BOARD_LANE_LABELS[lane]}
                    </h2>
                    <span className="figure text-xs text-muted">
                      {narrowed && mine.length !== total ? `${mine.length}/${total}` : total}
                    </span>
                  </header>
                  <div className="space-y-2">
                    {board.isPending ? (
                      <div className="skeleton h-24 rounded-lg" />
                    ) : (
                      mine.map((c) => (
                        <Card
                          key={c.shipmentId}
                          card={c}
                          nowMinute={b?.nowMinute ?? 0}
                          onOpen={() => setOpen(c)}
                        />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>

        <aside className="xl:sticky xl:top-20">
          <Panel
            title="Drivers"
            description={
              drivers.length === 0 ? "Nobody on the roster for this day" : railSummary(drivers)
            }
          >
            {drivers.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-muted">
                Schedule a shift on the{" "}
                <Link href="/admin/drivers" className="link-quiet">
                  fleet desk
                </Link>{" "}
                to put someone on the board.
              </p>
            ) : (
              <ul className="divide-y divide-black/[0.06]">
                {drivers.map((d) => (
                  <Rail
                    key={d.driverId}
                    d={d}
                    selected={driver === d.driverId}
                    onSelect={() => setDriver(driver === d.driverId ? "" : d.driverId)}
                  />
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>

      {open && (
        <CardDialog
          card={open}
          date={date}
          onClose={() => setOpen(null)}
          onError={onError}
          onDone={() => {
            setOpen(null);
            setError(null);
            void qc.invalidateQueries({ queryKey: ["admin", "board"] });
          }}
        />
      )}
    </div>
  );
}

const NO_DRIVER = "none";

/** Done for the day. Kept off the board unless asked for, so the live lanes get the width. */
const FINISHED: BoardLane[] = ["delivered", "returned_to_sender"];

const LANE_DOT: Record<BoardLane, string> = {
  unassigned: "bg-[#C13B73]",
  awaiting_driver: "bg-[#8E8E93]",
  en_route_collection: "bg-[#2563EB]",
  collected: "bg-[#2563EB]",
  in_transit: "bg-[#2563EB]",
  out_for_delivery: "bg-[#7C5CFF]",
  on_hold: "bg-[#B26B00]",
  delivered: "bg-[#1B7F4B]",
  failed: "bg-[#C13B73]",
  returned_to_sender: "bg-[#8E8E93]",
};

const EXCEPTION_ICON: Record<BoardExceptionKind, string> = {
  behind_schedule: "schedule",
  overdue: "event_busy",
  failed_attempt: "error",
  no_driver: "person_off",
  changed_after_assignment: "edit_note",
  change_awaiting_decision: "pending_actions",
};

/** Everything the search box is allowed to match on, lower-cased once. */
function haystack(c: BoardCard): string {
  return [
    c.waybill,
    c.bookingReference,
    c.customerReference,
    c.accountName,
    c.delivery.address.formatted,
    c.delivery.address.suburb,
    c.delivery.contact?.name,
    c.delivery.contact?.phone,
    c.collection.address.suburb,
    c.driverName,
    c.tripReference,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function railSummary(drivers: BoardDriver[]): string {
  const count = (a: BoardDriver["activity"]) => drivers.filter((d) => d.activity === a).length;
  return (
    [
      [count("working"), "on route"],
      [count("ready") + count("planned"), "getting ready"],
      [count("available"), "free"],
    ]
      .filter(([n]) => (n as number) > 0)
      .map(([n, w]) => `${n} ${w}`)
      .join(" · ") || `${drivers.length} on the roster`
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * One delivery. Read top to bottom in the order a dispatcher asks: where is it going and by
 * when, whose is it, who has it. What needs a person sits above all of that, in the one colour
 * the board reserves for it.
 */
function Card({
  card,
  nowMinute,
  onOpen,
}: {
  card: BoardCard;
  nowMinute: number;
  onOpen: () => void;
}) {
  const late = card.exceptions.includes("behind_schedule") || card.exceptions.includes("overdue");
  const flagged = card.exceptions.length > 0;
  const window =
    card.window?.startMinute != null && card.window.endMinute != null
      ? `${minutesToClock(card.window.startMinute)}-${minutesToClock(card.window.endMinute)}`
      : null;
  const recipient = card.delivery.contact?.name;
  const parcels = card.parcels.reduce((n, p) => n + p.quantity, 0);
  const needsDriver = card.status === "booked" || card.status === "assigned";
  return (
    <article
      className={`group relative rounded-lg border bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-shadow hover:shadow-md ${
        flagged ? "border-[#C13B73]/35" : "border-black/[0.06]"
      }`}
    >
      {flagged && (
        <ul className="mb-2 space-y-0.5">
          {card.exceptions.map((e) => (
            <li key={e} className="flex items-center gap-1 text-[11px] font-medium text-[#C13B73]">
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                {EXCEPTION_ICON[e]}
              </span>
              {BOARD_EXCEPTION_LABELS[e]}
              {e === "behind_schedule" && card.window?.endMinute != null && (
                <span className="font-normal text-muted">
                  · {nowMinute - card.window.endMinute} min over
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-baseline justify-between gap-2">
        {/* The whole card opens it; this button carries the name for screen readers. */}
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 truncate text-left text-sm font-medium after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none"
          aria-label={`${card.waybill}, ${card.delivery.address.suburb ?? card.delivery.address.formatted}`}
        >
          {card.delivery.address.suburb ?? card.delivery.address.formatted}
        </button>
        <span
          className={`figure shrink-0 text-xs ${late ? "font-medium text-[#C13B73]" : "text-muted"}`}
        >
          {window ?? (card.serviceLevelCode === "on_demand" ? "On demand" : "Any time")}
        </span>
      </div>
      <div className="mt-0.5 truncate text-xs text-muted">
        {recipient ? `${recipient} · ` : ""}
        {card.accountName}
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
        <span className="font-mono">{card.waybill}</span>
        <span aria-hidden="true">·</span>
        <span className="truncate">from {card.collection.address.suburb ?? "?"}</span>
        {parcels > 1 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="figure whitespace-nowrap">{parcels} parcels</span>
          </>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          {card.driverName ? (
            <>
              <span
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-ink text-[9px] font-medium text-white"
                aria-hidden="true"
              >
                {initials(card.driverName)}
              </span>
              <span className="truncate">{card.driverName.split(" ")[0]}</span>
              {card.stopSequence != null && (
                <span className="figure whitespace-nowrap text-muted">
                  · stop {card.stopSequence}
                </span>
              )}
            </>
          ) : needsDriver ? (
            <button
              type="button"
              onClick={onOpen}
              className="relative z-10 font-medium text-brand-pink hover:underline"
            >
              Assign a driver
            </button>
          ) : (
            <span className="text-muted">No driver</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted">
          {card.etaMinute != null && (
            <span className="figure">ETA {minutesToClock(card.etaMinute)}</span>
          )}
          {/* Quick links sit above the card's own click target. */}
          <Link
            href={`/admin/shipments/${card.shipmentId}`}
            className="relative z-10 grid h-6 w-6 place-items-center rounded hover:bg-black/[0.05] hover:text-ink"
            title="Open shipment"
            aria-label={`Open shipment ${card.waybill}`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              open_in_new
            </span>
          </Link>
          {card.tripId && (
            <Link
              href={`/admin/trips/${card.tripId}`}
              className="relative z-10 grid h-6 w-6 place-items-center rounded hover:bg-black/[0.05] hover:text-ink"
              title={`Open trip ${card.tripReference ?? ""}`}
              aria-label={`Open trip ${card.tripReference ?? ""}`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                route
              </span>
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}

function Rail({
  d,
  selected,
  onSelect,
}: {
  d: BoardDriver;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li className={`px-5 py-3 ${selected ? "bg-black/[0.03]" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          title={selected ? "Show every driver's cards" : `Show only ${d.name}'s cards`}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <span
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-medium ${
              selected ? "bg-ink text-white" : "bg-canvas text-ink"
            }`}
            aria-hidden="true"
          >
            {initials(d.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{d.name}</span>
            <span className="block text-xs text-muted">
              {d.vehicleRegistration ?? "no vehicle"}
            </span>
          </span>
        </button>
        <Chip tone={ACTIVITY_TONE[d.activity]}>{ACTIVITY_LABELS[d.activity]}</Chip>
      </div>
      {d.progress && (
        <div className="mt-2.5">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-muted">{d.tripReference ?? "no trip"}</span>
            <span className="figure">
              {d.progress.done}/{d.progress.total} stops
            </span>
          </div>
          <div className="mt-1 h-1 rounded bg-[#EDEDF0]">
            <div
              className="h-1 rounded bg-[#1B7F4B]"
              style={{
                width: `${d.progress.total === 0 ? 0 : (d.progress.done / d.progress.total) * 100}%`,
              }}
            />
          </div>
        </div>
      )}
      {d.currentStop && (
        <div className="mt-2 text-xs">
          <span className="text-muted">
            {d.currentStop.kind === "collection" ? "Collecting at" : "Delivering to"}{" "}
          </span>
          {d.currentStop.address}
        </div>
      )}
      {d.behindCount > 0 && (
        <div className="mt-1 text-xs text-[#C13B73]">
          {d.behindCount} stop{d.behindCount === 1 ? "" : "s"} past its window
        </div>
      )}
      <div className="mt-2 flex items-center gap-3 text-xs">
        {d.tripId && (
          <Link href={`/admin/trips/${d.tripId}`} className="link-quiet">
            Trip
          </Link>
        )}
        <Link href={`/admin/live?driver=${d.driverId}`} className="link-quiet">
          Map
        </Link>
        {d.lastSeen && (
          <span className="ml-auto text-[11px] text-muted">
            seen {d.lastSeen.ageMinutes === 0 ? "just now" : `${d.lastSeen.ageMinutes} min ago`}
          </span>
        )}
      </div>
    </li>
  );
}

/**
 * Everything about one shipment, plus who should take it.
 *
 * The recommendation shows its reason rather than just a name: a dispatcher who cannot see why
 * a driver was suggested either follows it blindly or stops reading it, and both are worse than
 * no suggestion.
 */
function CardDialog({
  card,
  date,
  onClose,
  onError,
  onDone,
}: {
  card: BoardCard;
  date: string;
  onClose: () => void;
  onError: (e: unknown) => void;
  /** Called after anything that moves the card, so the board is re-read. */
  onDone: () => void;
}) {
  const recs = useQuery({
    queryKey: ["admin", "board", "recs", card.shipmentId],
    queryFn: () =>
      api<AssignmentRecommendation[]>(
        `/v1/admin/dispatch/board/recommendations/${card.shipmentId}`,
      ),
    enabled: card.status === "booked" || card.status === "assigned",
  });
  const assign = useMutation({
    mutationFn: (driverId: string) =>
      api<{ tripId: string }>("/v1/admin/dispatch/board/assign", {
        method: "POST",
        json: { shipmentId: card.shipmentId, driverId, date },
      }),
    onSuccess: onDone,
    onError,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4">
      <div className="panel my-8 w-full max-w-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="section-title font-mono">{card.waybill}</h2>
            <p className="mt-0.5 text-xs text-muted">
              {card.bookingReference}
              {card.customerReference && ` · their ref ${card.customerReference}`} ·{" "}
              {card.accountName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Chip tone="info">{BOARD_LANE_LABELS[card.lane]}</Chip>
            <button type="button" onClick={onClose} className="link-quiet text-sm">
              close
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Leg
            title="Collect"
            address={card.collection.address.formatted}
            contact={card.collection.contact}
          />
          <Leg
            title="Deliver"
            address={card.delivery.address.formatted}
            contact={card.delivery.contact}
          />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label="Service" value={card.serviceLevelCode} />
          <Fact
            label="Slot"
            value={card.slotDate ? `${card.slotDate} ${card.slotWindowKey ?? ""}` : "on demand"}
          />
          <Fact label="Price" value={rands(card.priceCents)} />
          <Fact
            label="Declared"
            value={card.declaredValueCents ? rands(card.declaredValueCents) : "-"}
          />
          <Fact label="Parcels" value={String(card.parcels.reduce((n, p) => n + p.quantity, 0))} />
          <Fact label="Driver" value={card.driverName ?? "none"} />
          <Fact label="Trip" value={card.tripReference ?? "none"} />
          <Fact
            label="Window"
            value={
              card.window?.startMinute != null && card.window.endMinute != null
                ? `${minutesToClock(card.window.startMinute)}-${minutesToClock(card.window.endMinute)}`
                : "any time"
            }
          />
        </dl>

        {card.instructions && (
          <p className="mt-4 rounded bg-[#FBF7F0] p-3 text-sm text-[#8A5A12]">
            {card.instructions}
          </p>
        )}

        {card.exceptions.length > 0 && (
          <ul className="mt-4 space-y-1">
            {card.exceptions.map((e) => (
              <li key={e} className="text-sm text-[#C13B73]">
                {BOARD_EXCEPTION_LABELS[e]}
              </li>
            ))}
          </ul>
        )}

        {recs.isSuccess && recs.data.length > 0 && (
          <div className="mt-5">
            <h3 className="label-mini">Suggested driver</h3>
            <ul className="mt-2 divide-y divide-black/[0.06]">
              {recs.data.map((r, i) => (
                <li key={r.driverId} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {r.name}
                      {i === 0 && <span className="ml-2 chip chip-good">best</span>}
                    </div>
                    <div className="text-xs text-muted">{r.reason}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => assign.mutate(r.driverId)}
                    disabled={assign.isPending}
                    className="btn btn-secondary btn-sm shrink-0"
                  >
                    {r.tripReference ? "Add to day" : "Start a day"}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {recs.isSuccess && recs.data.length === 0 && (
          <p className="mt-5 text-sm text-muted">
            No driver has a shift with spare capacity for this date. Schedule one on the{" "}
            <Link href="/admin/drivers" className="link-quiet">
              fleet desk
            </Link>
            .
          </p>
        )}

        <StatusControl card={card} onError={onError} onDone={onDone} />

        <div className="mt-5 flex justify-end gap-2">
          <Link href={`/admin/shipments/${card.shipmentId}`} className="btn btn-secondary btn-sm">
            Open shipment
          </Link>
          {card.tripId && (
            <Link href={`/admin/trips/${card.tripId}`} className="btn btn-primary btn-sm">
              Open trip
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Moving a shipment by hand.
 *
 * Only the statuses reachable from where it is now, read off the same transition table the
 * engine enforces — so the console cannot ask for a move the engine will refuse, and a
 * dispatcher is not left guessing which of ten words is allowed.
 *
 * `returned_to_sender` lives here rather than in the driver's app on purpose: ending the job
 * bears on what the customer is charged, and that is a dispatcher's decision.
 */
function StatusControl({
  card,
  onError,
  onDone,
}: {
  card: BoardCard;
  onError: (e: unknown) => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<ShipmentStatus | null>(null);
  /*
    The office can jump ahead of the driver's steps (OFFICE_TRANSITIONS). Cancelling is offered
    only before collection, and goes through the booking rather than a status change, because it
    has to refund the customer and give the slot back. It cancels the whole booking.
  */
  const cancellable = card.status === "booked" || card.status === "assigned";
  const next = [
    ...OFFICE_TRANSITIONS[card.status].filter((x) => x !== "cancelled"),
    ...(cancellable ? (["cancelled"] as const) : []),
  ];

  const move = useMutation({
    mutationFn: (status: ShipmentStatus) =>
      status === "cancelled"
        ? api(`/v1/admin/bookings/${card.bookingId}/cancel`, {
            method: "POST",
            json: { reason: note.trim() },
          })
        : api(`/v1/admin/dispatch/shipments/${card.shipmentId}/status`, {
            method: "POST",
            json: { status, note: note.trim() || undefined },
          }),
    onSuccess: onDone,
    onError,
  });

  if (next.length === 0) {
    return (
      <p className="mt-5 text-sm text-muted">
        {SHIPMENT_STATUS_LABELS[card.status]}, nothing further happens to this shipment.
      </p>
    );
  }

  const needsNote = picked ? NOTE_REQUIRED.includes(picked) : false;
  return (
    <div className="mt-5 border-t border-black/[0.06] pt-4">
      <h3 className="label-mini">Move this shipment</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {next.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setPicked(status === picked ? null : status)}
            className={`btn btn-sm ${status === picked ? "btn-primary" : "btn-secondary"}`}
          >
            {SHIPMENT_STATUS_LABELS[status]}
          </button>
        ))}
      </div>
      {picked && (
        <div className="mt-3">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              needsNote
                ? "Why, the customer will ask, and this is the answer"
                : "A note, if it helps (optional)"
            }
            maxLength={300}
            className="input w-full"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {picked === "cancelled"
                ? "Cancels the whole booking and every delivery on it, and refunds the customer."
                : picked === "delivered"
                  ? "No proof of delivery is captured this way. The assigned driver is still paid."
                  : needsNote
                    ? "Recorded on the tracking timeline and sent to the customer."
                    : "Recorded on the tracking timeline."}
            </p>
            <button
              type="button"
              disabled={move.isPending || (needsNote && note.trim().length < 3)}
              onClick={() => move.mutate(picked)}
              className={`btn btn-sm shrink-0 ${picked === "cancelled" ? "btn-danger" : "btn-primary"}`}
            >
              {picked === "cancelled"
                ? "Cancel the booking"
                : `Mark ${SHIPMENT_STATUS_LABELS[picked].toLowerCase()}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The moves a customer rings up about. "On hold" with no reason is tomorrow morning's support
 * call, and a delivery recorded without the driver's proof needs a person's name against it.
 */
const NOTE_REQUIRED: ShipmentStatus[] = [
  "on_hold",
  "returned_to_sender",
  "failed",
  "delivered",
  "cancelled",
];

function Leg({
  title,
  address,
  contact,
}: {
  title: string;
  address: string;
  contact: { name: string; phone: string } | null;
}) {
  return (
    <div>
      <div className="label-mini">{title}</div>
      <div className="mt-1 text-sm">{address}</div>
      <div className="text-xs text-muted">
        {contact ? `${contact.name} · ${contact.phone}` : "no contact"}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label-mini">{label}</dt>
      <dd className="mt-0.5 text-sm">{value}</dd>
    </div>
  );
}
