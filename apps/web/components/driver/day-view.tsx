"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { DriverDay, DriverStop } from "@delicate/contracts";
import type { Queue } from "@delicate/contracts/driver";
import { ChevronRight } from "lucide-react";
import { rands } from "@/lib/money";
import { signOut } from "@/lib/session";
import { openView } from "@/lib/driver/nav";
import { discard, flush, retry } from "@/lib/driver/outbox";
import type { DriverMe } from "@/lib/driver/snapshot";
import { endTracking } from "@/lib/driver/tracking";
import { clockTime, dayLabel } from "./format";
import { InstallHint } from "./install-hint";
import { ShiftCard } from "./shift-card";
import { StopCard, stopKey } from "./stop-card";
import { DRIVER_KEY } from "./use-day";
import { Action, Card, Screen, Sheet } from "./ui";

type Tab = "all" | "collections" | "deliveries";
const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "collections", label: "Collect" },
  { key: "deliveries", label: "Deliver" },
];

/** A failed attempt closes a stop too, and must not be read back to the driver as delivered. */
function doneSummary(stops: DriverStop[]): string {
  const count = (status: string) =>
    stops.filter((s) => s.kind === "drop" && s.status === status).length;
  const parts = [
    `${stops.filter((s) => s.kind === "collection").length} collected`,
    `${count("delivered")} delivered`,
  ];
  if (count("failed") > 0) parts.push(`${count("failed")} not delivered`);
  return `${parts.join(", ")}.`;
}

/**
 * The driver's day: what is next, how much is left, and am I finished.
 *
 * Later days sit under their own heading, so Friday's drop is never mistaken for the next place
 * to drive to.
 */
export function DayView({
  me,
  day,
  outbox,
  staleSince,
}: {
  me: DriverMe;
  day: DriverDay;
  outbox: Queue;
  /** When the list was last right, if the engine cannot be reached now. */
  staleSince: number | null;
}) {
  const [tab, setTab] = useState<Tab>("all");
  const { progress, stops, upcoming } = day;
  const shown = stops.filter(
    (s) => tab === "all" || (tab === "collections") === (s.kind === "collection"),
  );

  return (
    <Screen>
      {staleSince !== null && (
        <p role="status" className="alert-info">
          No signal. This is your day as it was
          {staleSince > 0 ? ` at ${clockTime(staleSince)}` : ""}. Keep working: what you mark is
          saved, and sent when the signal is back.
        </p>
      )}

      <ShiftCard me={me} day={day} />
      <OutboxCard queue={outbox} />
      <InstallHint />
      <NewStops stops={stops} />

      {progress.allDone && (
        <div className="alert-success p-4">
          <h2 className="font-display text-lg font-bold">All done for today</h2>
          <p className="mt-1">{doneSummary(stops)} Anything dispatch adds will appear here.</p>
        </div>
      )}

      {stops.length === 0 ? (
        <Card>
          <h2 className="section-title">Nothing for today yet</h2>
          <p className="lede mt-1">
            Work appears here as dispatch assigns it. The list refreshes on its own while this page
            is open.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Show">
            {TABS.map(({ key, label }) => {
              const left = progress[key].outstanding;
              const on = key === tab;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTab(key)}
                  className={`min-h-11 rounded-2xl border text-sm font-semibold transition-colors ${
                    on ? "border-ink bg-ink text-white" : "border-line bg-white text-[#3A3631]"
                  }`}
                >
                  {label}
                  {progress[key].total === 0 ? "" : left === 0 ? " ✓" : ` ${left}`}
                </button>
              );
            })}
          </div>
          {day.route && day.route.savedKm > 0 && !progress.allDone && (
            <p className="px-1 text-sm text-muted">
              About {day.route.totalKm} km in this order, {day.route.savedKm} km shorter than the
              order they came in.
            </p>
          )}
          {shown.length === 0 && (
            <Card>
              <p className="lede">Nothing in this list. Tap All to see the rest of the day.</p>
            </Card>
          )}
          {shown.map((stop) => (
            <StopCard key={stopKey(stop)} stop={stop} queue={outbox} />
          ))}
        </>
      )}

      <Upcoming stops={upcoming} today={day.date} />

      <button type="button" onClick={() => openView({ name: "earnings" })} className="text-left">
        <Card className="flex items-center justify-between active:bg-[#FAFAF9]">
          <span>
            <span className="label-mini block">Owed to you</span>
            <span className="figure text-xl font-bold text-ink">{rands(me.owedEarningsCents)}</span>
          </span>
          <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
        </Card>
      </button>

      <SignOut unsent={outbox.length} />
    </Screen>
  );
}

function SignOut({ unsent }: { unsent: number }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Action variant="secondary" onClick={() => setAsking(true)}>
        Sign out
      </Action>
      {asking && (
        <Sheet title="Sign out?" onClose={() => setAsking(false)}>
          <p className="lede">
            {unsent > 0
              ? `${unsent === 1 ? "One update has" : `${unsent} updates have`} not been sent yet. They stay on this phone and only go once you sign in here again, so wait for them if you can.`
              : "You will need your email and password to sign in again."}
          </p>
          <Action
            variant="danger"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              await endTracking();
              await signOut();
              router.replace("/login?next=/driver");
            }}
          >
            {unsent > 0 ? "Sign out anyway" : "Sign out"}
          </Action>
          <Action variant="secondary" onClick={() => setAsking(false)}>
            Stay signed in
          </Action>
        </Sheet>
      )}
    </>
  );
}

/**
 * Quiet while updates are only waiting for signal. Loud when the engine has refused one: the
 * parcel was handed over whatever it said, so a person has to decide what happens next.
 */
function OutboxCard({ queue }: { queue: Queue }) {
  const qc = useQueryClient();
  const [discarding, setDiscarding] = useState<string | null>(null);
  const stuck = queue.filter((a) => a.stuck);
  const waiting = queue.length - stuck.length;
  const refresh = () => qc.invalidateQueries({ queryKey: DRIVER_KEY });
  if (queue.length === 0) return null;
  return (
    <Card className={stuck.length ? "border-[#C13B73]" : ""}>
      {waiting > 0 && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-[#3A3631]">
            {waiting === 1 ? "One update is" : `${waiting} updates are`} waiting to be sent.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm min-h-11 shrink-0"
            onClick={() => void flush(true).then(refresh)}
          >
            Send now
          </button>
        </div>
      )}
      {stuck.map((a) => (
        <div key={a.id} className={waiting > 0 ? "mt-4" : ""}>
          <p className="font-semibold text-[#C13B73]">Could not send: {a.label}</p>
          <p className="mt-1 text-sm text-muted">{a.lastError}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Action variant="secondary" onClick={() => void retry(a.id).then(refresh)}>
              Try again
            </Action>
            <Action variant="danger" onClick={() => setDiscarding(a.id)}>
              Discard
            </Action>
          </div>
        </div>
      ))}
      {discarding && (
        <Sheet title="Discard this update?" onClose={() => setDiscarding(null)}>
          <p className="lede">
            The office will not hear about it from this phone. Tell dispatch what happened so they
            can record it.
          </p>
          <Action
            variant="danger"
            onClick={() => {
              void discard(discarding);
              setDiscarding(null);
            }}
          >
            Discard it
          </Action>
          <Action variant="secondary" onClick={() => setDiscarding(null)}>
            Keep it
          </Action>
        </Sheet>
      )}
    </Card>
  );
}

/** What this visit has already shown, kept outside the screen so opening a stop does not reset it. */
let known: Set<string> | null = null;

/**
 * Stops that were not there the last time the list was read.
 *
 * The page cannot buzz a phone in a pocket, but it can say so when the driver is looking. A glance
 * at a list of nine stops does not otherwise reveal that it was eight.
 */
function NewStops({ stops }: { stops: DriverStop[] }) {
  const [count, setCount] = useState(0);
  const previous = useRef<DriverStop[] | null>(null);
  useEffect(() => {
    if (previous.current === stops) return;
    previous.current = stops;
    const keys = stops.map(stopKey);
    const arrived = known ? keys.filter((k) => !known!.has(k)).length : 0;
    known = new Set([...(known ?? []), ...keys]);
    if (arrived > 0) {
      setCount((n) => n + arrived);
      navigator.vibrate?.(200);
    }
  }, [stops]);
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={() => setCount(0)}
      className="rounded-xl bg-brand-pink px-4 py-3 text-left text-sm font-semibold text-white"
    >
      {count === 1 ? "A new stop has" : `${count} new stops have`} been added to your day. Tap to
      dismiss.
    </button>
  );
}

function Upcoming({ stops, today }: { stops: DriverStop[]; today: string }) {
  if (stops.length === 0) return null;
  const byDate = new Map<string, DriverStop[]>();
  for (const stop of stops) {
    const date = stop.slotDate ?? today;
    byDate.set(date, [...(byDate.get(date) ?? []), stop]);
  }
  return (
    <section className="mt-3 flex flex-col gap-3">
      <div className="px-1">
        <h2 className="section-title">Coming up</h2>
        <p className="text-sm text-muted">Later days, not part of today's count.</p>
      </div>
      {[...byDate].map(([date, list]) => (
        <div key={date} className="flex flex-col gap-3">
          <h3 className="label-mini px-1">{dayLabel(date)}</h3>
          {list.map((stop) => (
            <StopCard key={stopKey(stop)} stop={stop} queue={[]} later />
          ))}
        </div>
      ))}
    </section>
  );
}
