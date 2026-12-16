"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverDay } from "@delicate/contracts";
import { Fuel, Gauge } from "lucide-react";
import { Chip } from "@/components/ui";
import { engine } from "@/lib/driver/engine";
import { openView } from "@/lib/driver/nav";
import { phone } from "@/lib/driver/platform";
import type { DriverMe } from "@/lib/driver/snapshot";
import { askAgain, positionNow, useTracking } from "@/lib/driver/tracking";
import { clockTime, dayLabel, decimal } from "./format";
import { DRIVER_KEY } from "./use-day";
import { Action, Card, INPUT, Sheet } from "./ui";
import { say } from "./errors";

/** Who, what day, and the one button that puts them to work. */
export function ShiftCard({ me, day }: { me: DriverMe; day: DriverDay }) {
  const qc = useQueryClient();
  const [logging, setLogging] = useState(false);
  const online = day.shift?.status === "open";
  const { all, allDone } = day.progress;

  const clock = useMutation({
    mutationFn: async (to: "start" | "end") =>
      engine(`/v1/driver/shift/${to}`, {
        // Sent if the phone will give one. The button has to work with location switched off.
        json: { location: await positionNow() },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: DRIVER_KEY }),
  });

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label-mini">{dayLabel(day.date)}</p>
          <h1 className="font-display text-xl font-extrabold tracking-tight">
            {me.driver.fullName}
          </h1>
          {day.trip && <p className="font-mono mt-0.5 text-xs text-muted">{day.trip.reference}</p>}
        </div>
        {all.total > 0 && (
          <Chip tone={allDone ? "good" : "neutral"}>
            {allDone ? "All done" : `${all.outstanding} to go`}
          </Chip>
        )}
      </div>

      <Action
        className="mt-4"
        variant={online ? "secondary" : "primary"}
        busy={clock.isPending}
        onClick={() => clock.mutate(online ? "end" : "start")}
      >
        {online ? "Go offline" : day.shift?.startedAt ? "Go online again" : "Go online"}
      </Action>
      {clock.error && <p className="alert-error mt-3">{say(clock.error)}</p>}

      <Position
        working={online || all.outstanding > 0}
        since={online && day.shift?.startedAt ? day.shift.startedAt : null}
      />

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Action variant="secondary" onClick={() => openView({ name: "fuel" })}>
          <Fuel className="h-4 w-4" aria-hidden /> Log fuel
        </Action>
        <Action variant="secondary" onClick={() => setLogging(true)}>
          <Gauge className="h-4 w-4" aria-hidden /> Odometer
        </Action>
      </div>
      {logging && <OdometerSheet onClose={() => setLogging(false)} />}
    </Card>
  );
}

/** Whether anybody can see the van, in plain words, including when they cannot. */
function Position({ working, since }: { working: boolean; since: string | null }) {
  const tracking = useTracking();
  return (
    <div className="mt-3 text-sm text-muted" aria-live="polite">
      {!working ? (
        <p>You are offline. Your position is not shared.</p>
      ) : tracking === "denied" ? (
        <LocationHelp />
      ) : tracking === "on" ? (
        <p>
          {since ? `Online since ${clockTime(Date.parse(since))}. ` : ""}Sharing your position while
          this page is on the screen. It pauses when you open Maps or lock the phone, and carries on
          when you come back.
        </p>
      ) : tracking === "unavailable" ? (
        <p>Looking for your position. Being outside or near a window helps.</p>
      ) : (
        <p>Finding your position. Tap Allow if your phone asks.</p>
      )}
    </div>
  );
}

/** The setting is in a different place on each phone, so say where rather than "in settings". */
function LocationHelp() {
  const where =
    phone() === "ios"
      ? "On your iPhone, open Settings, then Privacy & Security, Location Services, Safari Websites, and choose While Using the App."
      : "Tap the icon beside the web address, open Permissions, and allow Location.";
  return (
    <div className="alert-error">
      <p className="font-semibold">Location is switched off for this page</p>
      <p className="mt-1">
        Dispatch and your recipients cannot see you coming. {where} Then come back here and tap Try
        again. You can still do your deliveries without it.
      </p>
      <button
        type="button"
        onClick={askAgain}
        className="btn btn-danger btn-sm mt-3 min-h-11 bg-white"
      >
        Try again
      </button>
    </div>
  );
}

function OdometerSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [reading, setReading] = useState("");
  const km = decimal(reading);
  const save = useMutation({
    mutationFn: async () => {
      const shift = await engine<unknown>("/v1/driver/odometer", {
        json: { odometerKm: km, location: await positionNow() },
      });
      if (!shift) throw new Error("Go online first, so there is a day to record it against.");
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: DRIVER_KEY });
      onClose();
    },
  });
  return (
    <Sheet title="Odometer reading" onClose={onClose}>
      <p className="lede">
        Optional. The first reading of the day is kept as the opening one and the last as the
        closing one.
      </p>
      <label className="block">
        <span className="field-label">Kilometres</span>
        <input
          className={`${INPUT} mt-1.5`}
          inputMode="decimal"
          autoComplete="off"
          value={reading}
          onChange={(e) => setReading(e.target.value)}
        />
      </label>
      {save.error && <p className="alert-error">{say(save.error)}</p>}
      <Action busy={save.isPending} disabled={km === null} onClick={() => save.mutate()}>
        Save reading
      </Action>
      <Action variant="secondary" onClick={onClose}>
        Cancel
      </Action>
    </Sheet>
  );
}
