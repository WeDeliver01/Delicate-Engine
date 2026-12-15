"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import type {
  BlackoutDate,
  CatalogResponse,
  SlotAvailability,
  SlotPolicy,
  WindowBandAvailability,
} from "@delicate/contracts";
import { api, ApiRequestError } from "@/lib/api";
import { minutesToClock } from "@/lib/money";
import { PageHeader } from "@/components/ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Dispatcher: the weekly policy, the next two weeks of slots, and blackout dates. */
export default function AdminCapacity() {
  const qc = useQueryClient();
  const policy = useQuery({
    queryKey: ["admin", "capacity", "policy"],
    queryFn: () => api<SlotPolicy>("/v1/admin/capacity/policy"),
  });
  // Which service levels a window belongs to is picked from this list -- on-demand left out,
  // since it never touches the slot system at all.
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogResponse>("/v1/public/catalog", { account: null }),
  });
  const slotServiceLevels = (catalog.data?.serviceLevels ?? []).filter((s) => s.requiresSlot);
  const slots = useQuery({
    queryKey: ["admin", "capacity", "slots"],
    queryFn: () => api<SlotAvailability[]>("/v1/admin/capacity/slots"),
    refetchInterval: 15_000,
  });
  const blackouts = useQuery({
    queryKey: ["admin", "capacity", "blackouts"],
    queryFn: () => api<BlackoutDate[]>("/v1/admin/capacity/blackouts"),
  });
  const [error, setError] = useState<string | null>(null);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["admin", "capacity"] });
  const onError = (e: unknown) => setError(e instanceof ApiRequestError ? e.message : String(e));

  const setSlot = useMutation({
    mutationFn: (body: { date: string; windowKey: string; closed?: boolean; capacity?: number }) =>
      api("/v1/admin/capacity/slots/set", { method: "POST", json: body }),
    onSuccess: invalidate,
    onError,
  });
  const addBlackout = useMutation({
    mutationFn: (body: BlackoutDate) =>
      api("/v1/admin/capacity/blackouts", { method: "POST", json: body }),
    onSuccess: invalidate,
    onError,
  });
  const removeBlackout = useMutation({
    mutationFn: (date: string) => api(`/v1/admin/capacity/blackouts/${date}`, { method: "DELETE" }),
    onSuccess: invalidate,
    onError,
  });
  const [bo, setBo] = useState({ date: "", reason: "" });

  const days = [...new Set(slots.data?.map((s) => s.date) ?? [])];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Capacity"
        lede="How many bookings each slot can take, the rules that open and close them, and the days you are closed."
      />
      <div className="space-y-6">
        {error && <p className="alert-error">{error}</p>}
        {policy.data && (
          <PolicyForm
            policy={policy.data}
            serviceLevels={slotServiceLevels}
            onSaved={invalidate}
            onError={onError}
          />
        )}

        <section className="panel p-5">
          <h2 className="section-title">Next {days.length} operating days</h2>
          <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {days.map((d) => (
              <div key={d} className="panel p-3 text-sm">
                <p className="font-semibold">
                  {new Date(`${d}T00:00:00`).toLocaleDateString("en-ZA", {
                    weekday: "long",
                    day: "numeric",
                    month: "short",
                  })}
                </p>
                {slots.data
                  ?.filter((s) => s.date === d)
                  .map((s) => (
                    <div key={s.windowKey} className="mt-2 flex items-center justify-between gap-2">
                      <span>{s.label}</span>
                      <span className={`font-mono text-xs ${s.bookable ? "" : "text-[#C13B73]"}`}>
                        {s.booked}/{s.capacity}
                        {!s.bookable && ` · ${s.closedReason?.replace("_", " ")}`}
                      </span>
                      <div className="flex gap-1">
                        <button
                          onClick={() =>
                            setSlot.mutate({
                              date: d,
                              windowKey: s.windowKey,
                              closed: s.closedReason !== "closed",
                            })
                          }
                          className="chip chip-outline"
                        >
                          {s.closedReason === "closed" ? "open" : "close"}
                        </button>
                        <button
                          onClick={() => {
                            const v = prompt("Capacity for this slot", String(s.capacity));
                            if (v !== null)
                              setSlot.mutate({
                                date: d,
                                windowKey: s.windowKey,
                                capacity: Number(v),
                              });
                          }}
                          className="chip chip-outline"
                        >
                          cap
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </section>

        {policy.data?.timedWindow.enabled && <WindowBands onError={onError} />}

        <section className="panel p-5 text-sm">
          <h2 className="section-title">Blackout dates</h2>
          <ul className="mt-2 divide-y divide-black/[0.06]">
            {blackouts.data?.map((b) => (
              <li key={b.date} className="flex items-center justify-between py-2">
                <span>
                  {b.date} <span className="text-muted">{b.reason}</span>
                </span>
                <button
                  onClick={() => removeBlackout.mutate(b.date)}
                  className="text-xs text-[#C13B73] hover:underline"
                >
                  remove
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addBlackout.mutate({ date: bo.date, reason: bo.reason || null });
              setBo({ date: "", reason: "" });
            }}
            className="mt-3 flex gap-2"
          >
            <input
              type="date"
              required
              value={bo.date}
              onChange={(e) => setBo({ ...bo, date: e.target.value })}
              className="input px-2 py-1"
            />
            <input
              value={bo.reason}
              onChange={(e) => setBo({ ...bo, reason: e.target.value })}
              placeholder="Reason"
              className="flex-1 input px-2 py-1"
            />
            <button className="rounded-full bg-ink px-3 py-1 text-xs text-white">Add</button>
          </form>
        </section>
      </div>
    </div>
  );
}

function PolicyForm({
  policy,
  serviceLevels,
  onSaved,
  onError,
}: {
  policy: SlotPolicy;
  /** Which service levels a window can be tagged with — the ones that use the slot system. */
  serviceLevels: { code: string; name: string }[];
  onSaved: () => void;
  onError: (e: unknown) => void;
}) {
  const [p, setP] = useState(policy);
  useEffect(() => setP(policy), [policy]);
  const save = useMutation({
    mutationFn: () => api("/v1/admin/capacity/policy", { method: "PUT", json: p }),
    onSuccess: onSaved,
    onError,
  });
  const num = (k: "defaultCapacity" | "minLeadDays" | "cutoffMinutesBefore" | "horizonDays") => (
    <label className="block text-sm">
      <span className="text-subtle">
        {
          {
            defaultCapacity: "Default capacity per window",
            minLeadDays: "Minimum lead days",
            cutoffMinutesBefore: "Cut-off minutes before window",
            horizonDays: "Days offered ahead",
          }[k]
        }
      </span>
      <input
        type="number"
        value={p[k]}
        onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })}
        className="mt-1 w-full input px-2 py-1.5 font-mono"
      />
    </label>
  );
  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between">
        <h2 className="section-title">Slot policy</h2>
        <button onClick={() => save.mutate()} className="btn btn-primary btn-sm">
          Save policy
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {DAYS.map((d, i) => (
          <label
            key={d}
            className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${p.operatingDays.includes(i) ? "border-[#0A0A0A] bg-ink text-white" : "border-[#D2D2D7]"}`}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={p.operatingDays.includes(i)}
              onChange={(e) =>
                setP({
                  ...p,
                  operatingDays: e.target.checked
                    ? [...p.operatingDays, i].sort()
                    : p.operatingDays.filter((x) => x !== i),
                })
              }
            />
            {d}
          </label>
        ))}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        {num("defaultCapacity")}
        {num("minLeadDays")}
        {num("cutoffMinutesBefore")}
        {num("horizonDays")}
      </div>

      {/*
        What a customer is told is never a count -- "12 left" says how thin the fleet is
        running to anyone who books twice. Below this share of a window's capacity still
        free, it reads as "limited" rather than "healthy"; at zero it reads as closed, same
        as today. This is the only number that decides which word they see.
      */}
      <label className="mt-4 block max-w-xs text-sm">
        <span className="text-subtle">Reads as &ldquo;limited&rdquo; below (%)</span>
        <input
          type="number"
          step="1"
          min="0"
          max="100"
          value={p.healthLimitedBelowBps / 100}
          onChange={(e) =>
            setP({ ...p, healthLimitedBelowBps: Math.round(Number(e.target.value) * 100) })
          }
          className="mt-1 w-full input px-2 py-1.5 font-mono"
        />
        <span className="mt-1 block text-xs text-muted">
          A customer never sees a number of spaces, only whether a window looks healthy, limited, or
          closed.
        </span>
      </label>

      {/*
        Volume and concurrency are different constraints. The capacity above answers "how much
        work exists this half-day", which is what drivers on shift can cover. It cannot answer
        "how many promises are there for 09:00" — four drivers can cover forty morning stops and
        still not be in four places at a quarter past nine.
      */}
      <div className="mt-6 border-t border-line pt-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={p.timedWindow.enabled}
            onChange={(e) =>
              setP({ ...p, timedWindow: { ...p.timedWindow, enabled: e.target.checked } })
            }
          />
          <span className="font-medium">Sell timed delivery windows</span>
        </label>
        <p className="mt-1 text-xs text-muted">
          A customer picks an hour and pays for it. Price the surcharge under{" "}
          <Link href="/admin/catalog" className="link-quiet">
            Pricing
          </Link>
          ; until you do, a window is free. Leave the places per hour at zero and nothing can be
          sold, which is the safe default.
        </p>
        {p.timedWindow.enabled && (
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            {(
              [
                ["capacityPerBand", "Places per hour"],
                ["bandMinutes", "Hour length (min)"],
                ["minMinutes", "Narrowest window (min)"],
                ["maxMinutes", "Widest window (min)"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block text-sm">
                <span className="text-subtle">{label}</span>
                <input
                  type="number"
                  value={p.timedWindow[key]}
                  onChange={(e) =>
                    setP({
                      ...p,
                      timedWindow: { ...p.timedWindow, [key]: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full input px-2 py-1.5 font-mono"
                />
              </label>
            ))}
          </div>
        )}
      </div>
      <h3 className="mt-4 section-title">Windows</h3>
      <p className="mt-1 text-xs text-muted">
        A window belongs to the service levels ticked below it. Standard and Express can cover the
        same hours and still be separate rows — each is its own capacity, because a 4-hour promise
        and a 2-hour promise are not the same amount of room on the same van.
      </p>
      {p.windows.map((w, i) => (
        <div key={i} className="mt-3 rounded-xl border border-line p-3">
          <div className="grid items-end gap-2 sm:grid-cols-5 text-sm">
            <label>
              <span className="text-xs text-subtle">Key</span>
              <input
                value={w.key}
                onChange={(e) =>
                  setP({
                    ...p,
                    windows: p.windows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                  })
                }
                className="mt-1 w-full input px-2 py-1 font-mono"
              />
            </label>
            <label>
              <span className="text-xs text-subtle">Label</span>
              <input
                value={w.label}
                onChange={(e) =>
                  setP({
                    ...p,
                    windows: p.windows.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
                className="mt-1 w-full input px-2 py-1"
              />
            </label>
            <label>
              <span className="text-xs text-subtle">Start</span>
              <input
                type="time"
                value={minutesToClock(w.startMinutes)}
                onChange={(e) =>
                  setP({
                    ...p,
                    windows: p.windows.map((x, j) =>
                      j === i ? { ...x, startMinutes: toMinutes(e.target.value) } : x,
                    ),
                  })
                }
                className="mt-1 w-full input px-2 py-1"
              />
            </label>
            <label>
              <span className="text-xs text-subtle">End</span>
              <input
                type="time"
                value={minutesToClock(w.endMinutes)}
                onChange={(e) =>
                  setP({
                    ...p,
                    windows: p.windows.map((x, j) =>
                      j === i ? { ...x, endMinutes: toMinutes(e.target.value) } : x,
                    ),
                  })
                }
                className="mt-1 w-full input px-2 py-1"
              />
            </label>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="text-xs text-subtle">Capacity</span>
                <input
                  type="number"
                  placeholder="default"
                  value={w.capacity ?? ""}
                  onChange={(e) =>
                    setP({
                      ...p,
                      windows: p.windows.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              capacity: e.target.value === "" ? null : Number(e.target.value),
                            }
                          : x,
                      ),
                    })
                  }
                  className="mt-1 w-full input px-2 py-1 font-mono"
                />
              </label>
              <button
                type="button"
                onClick={() => setP({ ...p, windows: p.windows.filter((_, j) => j !== i) })}
                className="mb-1 text-xs text-[#C13B73]"
              >
                ×
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-3 border-t border-black/[0.06] pt-3">
            {serviceLevels.length === 0 ? (
              <span className="text-xs text-muted">
                No pre-scheduled service levels yet — add one under Pricing first.
              </span>
            ) : (
              serviceLevels.map((sl) => (
                <label key={sl.code} className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={w.serviceLevels.includes(sl.code)}
                    onChange={(e) =>
                      setP({
                        ...p,
                        windows: p.windows.map((x, j) =>
                          j !== i
                            ? x
                            : {
                                ...x,
                                serviceLevels: e.target.checked
                                  ? [...x.serviceLevels, sl.code]
                                  : x.serviceLevels.filter((c) => c !== sl.code),
                              },
                        ),
                      })
                    }
                  />
                  {sl.name}
                </label>
              ))
            )}
            {w.serviceLevels.length === 0 && (
              <span className="text-xs text-[#C13B73]">
                Nothing ticked — this window belongs to every pre-scheduled service level.
              </span>
            )}
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          setP({
            ...p,
            windows: [
              ...p.windows,
              {
                key: "window",
                label: "New window",
                startMinutes: 9 * 60,
                endMinutes: 12 * 60,
                capacity: null,
                serviceLevels: [],
              },
            ],
          })
        }
        className="mt-3 text-xs text-brand-pink"
      >
        + Add window
      </button>
    </section>
  );
}

function toMinutes(clock: string): number {
  const [h, m] = clock.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Which hours are already promised away.
 *
 * Separate from the slot table above because it answers a different question: not how much work
 * there is that morning, but how many places are left at a quarter past nine.
 */
function WindowBands({ onError }: { onError: (e: unknown) => void }) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const bands = useQuery({
    queryKey: ["admin", "capacity", "windows", date],
    queryFn: () => api<WindowBandAvailability[]>(`/v1/admin/capacity/windows/${date}`),
  });
  useEffect(() => {
    if (bands.error) onError(bands.error);
  }, [bands.error, onError]);

  const clock = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-title">Timed windows sold</h2>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="input"
          aria-label="Window date"
        />
      </div>
      {(bands.data ?? []).length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          No hours configured for this date. Set the places per hour in the policy above.
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {(bands.data ?? []).map((b) => (
            <div
              key={b.startMinute}
              className={`rounded border px-3 py-2 text-sm ${
                b.remaining === 0 ? "border-[#C13B73] bg-[#FDF2F6]" : "border-[#D2D2D7]"
              }`}
            >
              <div className="font-mono text-xs">
                {clock(b.startMinute)}–{clock(b.endMinute)}
              </div>
              <div className={b.remaining === 0 ? "text-[#C13B73]" : "text-muted"}>
                {b.booked}/{b.capacity}
                {b.remaining === 0 && " · full"}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
