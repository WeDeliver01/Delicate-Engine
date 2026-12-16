"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverDay, FailRequest } from "@delicate/contracts";
import { attemptId, type Queue, statusOnPhone } from "@delicate/contracts/driver";
import { goBack } from "@/lib/driver/nav";
import { submit, type Submitted } from "@/lib/driver/outbox";
import { positionNow } from "@/lib/driver/tracking";
import { Gone } from "./collection-view";
import { Photos } from "./photos";
import { StatusControl } from "./status-control";
import { ArriveButton, NotSentYet, StopActions, StopDetails } from "./stop-details";
import { useDraft } from "./use-draft";
import { DRIVER_KEY } from "./use-day";
import { Action, BackBar, Card, INPUT, Screen } from "./ui";
import { say } from "./errors";

const REASONS: { key: FailRequest["reason"]; label: string }[] = [
  { key: "recipient_unavailable", label: "Nobody there" },
  { key: "wrong_address", label: "Wrong address" },
  { key: "refused", label: "Refused" },
  { key: "damaged", label: "Damaged" },
  { key: "other", label: "Other" },
];

/** The parcel, the door, the slip. */
const MAX_PHOTOS = 3;

/**
 * Deliver one drop, or say why not.
 *
 * Proof is a name and at least one photograph; the engine will not settle without it.
 */
export function DropView({ id, day, outbox }: { id: string; day: DriverDay; outbox: Queue }) {
  const qc = useQueryClient();
  const { draft, update, clear } = useDraft(id);
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState<FailRequest["reason"]>("recipient_unavailable");
  const [unsent, setUnsent] = useState<{ what: string; result: Submitted } | null>(null);
  const listed = [...day.stops, ...day.upcoming].find((s) => s.shipmentId === id);
  const stop = listed && { ...listed, status: statusOnPhone(outbox, listed) };
  // Only the outcome closes the form. Anything else waiting to go is sent ahead of it, and hiding
  // the form meanwhile would stop a driver with no signal, or lose the photo they are taking.
  const waiting = outbox.filter((a) => a.shipmentId === id && !a.stuck);
  const sending = waiting.find((a) => a.kind === "deliver" || a.kind === "fail");
  const receivedBy = draft.receivedBy.trim();

  const finish = async (result: Submitted, what: string) => {
    clear();
    await qc.invalidateQueries({ queryKey: DRIVER_KEY });
    if (result.landed) goBack();
    else setUnsent({ what, result });
  };

  const deliver = useMutation({
    mutationFn: async () => {
      const attempt = attemptId(Date.now());
      return submit({
        id: attempt,
        kind: "deliver",
        shipmentId: id,
        bookingId: stop?.bookingId ?? null,
        path: "/v1/driver/deliver",
        body: {
          shipmentId: id,
          receivedBy,
          photoDataUrl: draft.photos[0] ?? null,
          photoDataUrls: draft.photos.slice(1),
          note: draft.note.trim() || null,
          location: await positionNow(),
          attemptId: attempt,
        },
        label: `Delivered ${stop?.waybill ?? ""} to ${receivedBy}`,
      });
    },
    onSuccess: (result) => finish(result, "The delivery"),
  });

  const fail = useMutation({
    mutationFn: async () =>
      submit({
        id: attemptId(Date.now()),
        kind: "fail",
        shipmentId: id,
        bookingId: stop?.bookingId ?? null,
        path: "/v1/driver/fail",
        body: {
          shipmentId: id,
          reason,
          note: draft.note.trim() || null,
          photoDataUrl: draft.photos[0] ?? null,
          location: await positionNow(),
        },
        label: `Failed attempt on ${stop?.waybill ?? ""}`,
      }),
    onSuccess: (result) => finish(result, "The attempt"),
  });

  if (!stop) return <Gone what="delivery" />;

  const busy = deliver.isPending || fail.isPending;
  const inTheVan =
    stop.status === "collected" ||
    stop.status === "in_transit" ||
    stop.status === "out_for_delivery";
  const missing =
    !receivedBy && draft.photos.length === 0
      ? "Needs a name and a photo."
      : !receivedBy
        ? "Needs the name of who took it."
        : draft.photos.length === 0
          ? "Needs a photo."
          : null;

  return (
    <Screen>
      <BackBar title="Delivery" />
      <StopDetails stop={stop} today={day.date} sending={waiting.length > 0} />
      <StopActions stop={stop} />
      {!sending && <ArriveButton stop={stop} outbox={outbox} />}
      <StatusControl stop={stop} waiting={!!sending} />

      {sending && !busy ? (
        <p className="alert-info">{sending.label}. Saved on this phone and waiting to be sent.</p>
      ) : stop.status === "assigned" ? (
        <p className="alert-info">
          Collect this parcel first. You can deliver it once it is in the van.
        </p>
      ) : stop.done || !inTheVan ? null : !failing ? (
        <Card className="flex flex-col gap-3">
          <div>
            <h2 className="section-title">Proof of delivery</h2>
            <p className="text-sm text-muted">Who took it, and a photo of where you left it.</p>
          </div>
          <Text
            label="Received by"
            value={draft.receivedBy}
            max={120}
            capitalize="words"
            onChange={(v) => update({ receivedBy: v })}
          />
          <Photos
            photos={draft.photos}
            onChange={(photos) => update({ photos })}
            max={MAX_PHOTOS}
            label="Take a photo"
          />
          <Text
            label="Note (optional)"
            value={draft.note}
            max={300}
            onChange={(v) => update({ note: v })}
          />
          {deliver.error && <p className="alert-error">{say(deliver.error)}</p>}
          <Action busy={deliver.isPending} disabled={!!missing} onClick={() => deliver.mutate()}>
            Mark delivered
          </Action>
          {missing && <p className="text-center text-xs text-muted">{missing}</p>}
          <Action variant="danger" disabled={busy} onClick={() => setFailing(true)}>
            Could not deliver
          </Action>
        </Card>
      ) : (
        <Card className="flex flex-col gap-3">
          <fieldset>
            <legend className="section-title">What happened?</legend>
            <div className="mt-2 flex flex-col divide-y divide-line">
              {REASONS.map((r) => (
                <label key={r.key} className="flex min-h-12 items-center gap-3 text-[15px]">
                  <input
                    type="radio"
                    name="reason"
                    className="h-5 w-5 accent-[#E84A8A]"
                    checked={reason === r.key}
                    onChange={() => setReason(r.key)}
                  />
                  {r.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Text
            label="Note (optional)"
            value={draft.note}
            max={300}
            onChange={(v) => update({ note: v })}
          />
          <Photos
            photos={draft.photos.slice(0, 1)}
            onChange={(photos) => update({ photos })}
            max={1}
            label="Add a photo (optional)"
          />
          {fail.error && <p className="alert-error">{say(fail.error)}</p>}
          <Action variant="danger" busy={fail.isPending} onClick={() => fail.mutate()}>
            Report failed attempt
          </Action>
          <Action variant="secondary" disabled={busy} onClick={() => setFailing(false)}>
            Back
          </Action>
        </Card>
      )}

      {unsent && (
        <NotSentYet
          what={unsent.what}
          result={unsent.result}
          onClose={() => {
            setUnsent(null);
            goBack();
          }}
        />
      )}
    </Screen>
  );
}

function Text({
  label,
  value,
  max,
  capitalize = "sentences",
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  capitalize?: "words" | "sentences";
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      <input
        className={`${INPUT} mt-1.5`}
        value={value}
        maxLength={max}
        autoComplete="off"
        autoCapitalize={capitalize}
        enterKeyHint="done"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
