"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverNotifyResult, DriverStop, EtaChoice } from "@delicate/contracts";
import {
  attemptId,
  browserNavigationUrl,
  mailtoUrl,
  mapsWebUrl,
  smsUrl,
  telUrl,
  type Queue,
} from "@delicate/contracts/driver";
import { MapPin, MessageSquare, Phone } from "lucide-react";
import { engine } from "@/lib/driver/engine";
import { submit, type Submitted } from "@/lib/driver/outbox";
import { phone } from "@/lib/driver/platform";
import { positionNow } from "@/lib/driver/tracking";
import { dayLabel } from "./format";
import { StopChip } from "./stop-card";
import { DRIVER_KEY } from "./use-day";
import { Action, ActionLink, Card, Sheet } from "./ui";
import { say } from "./errors";

/** Who, where, what, and anything that changed since the driver last read it. */
export function StopDetails({
  stop,
  today,
  sending,
}: {
  stop: DriverStop;
  today: string;
  sending: boolean;
}) {
  return (
    <>
      {stop.changed && !stop.done && (
        /* Loud on purpose. The driver read this address at the depot and is steering from memory. */
        <div className="rounded-xl border-2 border-brand-pink bg-[#FCEEF4] p-4">
          <h2 className="section-title text-[#C13B73]">Changed since you were assigned</h2>
          <p className="mt-1 text-sm text-[#3A3631]">
            The {stop.changed.what.join(" and ")} {stop.changed.what.length > 1 ? "have" : "has"}{" "}
            been updated. What you see below is current.
          </p>
        </div>
      )}
      <Card>
        <div className="flex items-center justify-between gap-3">
          <StopChip stop={stop} sending={sending} />
          <span className="font-mono text-xs text-muted">
            {stop.waybill ?? stop.bookingReference}
          </span>
        </div>
        {stop.contact && <h2 className="section-title mt-2">{stop.contact.name}</h2>}
        <p className="mt-0.5 text-[15px] leading-snug text-[#3A3631]">{stop.address.formatted}</p>
        {stop.instructions && (
          <p className="mt-2 rounded-lg bg-surface px-3 py-2 text-[15px] text-[#3A3631]">
            {stop.instructions}
          </p>
        )}
        <p className="mt-2 text-sm text-muted">
          {stop.parcels.map((p) => `${p.quantity} × ${p.description ?? "parcel"}`).join(", ")}
        </p>
        {stop.slotDate && stop.slotDate > today && (
          <p className="mt-2 text-sm text-muted">
            Booked for {dayLabel(stop.slotDate)}
            {stop.slotWindowKey ? `, ${stop.slotWindowKey.replace(/_/g, " ")}` : ""}
          </p>
        )}
      </Card>
    </>
  );
}

const ETAS: EtaChoice[] = [5, 10, 30, "arrived"];

/**
 * Navigate, ring, and tell somebody how far out you are.
 *
 * Navigation and calls are ordinary links rather than buttons that run code. A phone only hands a
 * page over to another app on a direct tap, and a link is the one thing that always counts as one.
 */
export function StopActions({ stop }: { stop: DriverStop }) {
  const target = stop.kind === "collection" ? "collection" : "recipient";
  const [message, setMessage] = useState<DriverNotifyResult | null>(null);
  const which = phone();
  // A collection covers the whole booking, so it has no parcel of its own. Any one of them leads
  // the engine to the same sender.
  const shipmentId = stop.shipmentId ?? stop.shipments[0]?.shipmentId ?? null;
  const place = stop.address.location
    ? { ...stop.address.location, label: stop.address.formatted }
    : null;

  const notify = useMutation({
    mutationFn: ({ eta, channel }: { eta: EtaChoice; channel: "sms" | "email" }) =>
      engine<DriverNotifyResult>("/v1/driver/notify", {
        json: { shipmentId, target, channel, eta },
      }),
    onSuccess: setMessage,
  });

  return (
    <Card>
      {place ? (
        <ActionLink href={browserNavigationUrl(place, which)} newTab={which !== "ios"}>
          <MapPin className="h-4 w-4" aria-hidden /> Navigate
        </ActionLink>
      ) : (
        <p className="alert-info">
          This address was never placed on the map, so there is nothing to navigate to. Go by the
          written address, and let the office know.
        </p>
      )}
      {place && which === "ios" && (
        <a
          href={mapsWebUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          className="link-quiet flex min-h-11 items-center justify-center text-sm"
        >
          Use Google Maps instead
        </a>
      )}

      {stop.contact && (
        <div className={`mt-3 grid gap-3 ${stop.contact.altPhone ? "grid-cols-2" : ""}`}>
          {stop.contact.phone && (
            <ActionLink href={telUrl(stop.contact.phone)} variant="secondary">
              <Phone className="h-4 w-4" aria-hidden /> Call
            </ActionLink>
          )}
          {stop.contact.altPhone && (
            <ActionLink href={telUrl(stop.contact.altPhone)} variant="secondary">
              Other number
            </ActionLink>
          )}
        </div>
      )}

      {shipmentId && !stop.done && (
        <div className="mt-5">
          <h3 className="label-mini">
            Tell the {target === "recipient" ? "recipient" : "sender"} how far you are
          </h3>
          <div className="mt-2 grid grid-cols-4 gap-2">
            {ETAS.map((eta) => (
              <button
                key={eta}
                type="button"
                disabled={notify.isPending}
                onClick={() => notify.mutate({ eta, channel: "sms" })}
                className="min-h-12 rounded-xl border border-[#DAD6CF] text-sm font-semibold text-ink active:bg-line disabled:opacity-40"
              >
                {eta === "arrived" ? "Here" : `${eta} min`}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={notify.isPending}
            onClick={() => notify.mutate({ eta: "arrived", channel: "email" })}
            className="link-quiet mt-1 flex min-h-11 w-full items-center justify-center text-sm"
          >
            Email them that you are here
          </button>
          {notify.error && <p className="alert-error mt-2">{say(notify.error)}</p>}
        </div>
      )}

      {message && <MessageSheet result={message} onClose={() => setMessage(null)} />}
    </Card>
  );
}

/**
 * What became of the message.
 *
 * With no SMS provider configured the engine hands the words back for the driver to send. That
 * takes one more tap than in the native app, because a page that has just waited for an answer is
 * no longer allowed to open Messages by itself.
 */
function MessageSheet({ result, onClose }: { result: DriverNotifyResult; onClose: () => void }) {
  if (result.delivery === "engine") {
    return (
      <Sheet title="Sent" onClose={onClose}>
        <p className="lede">We have sent it by {result.channel === "sms" ? "text" : "email"}.</p>
        <Action onClick={onClose}>Done</Action>
      </Sheet>
    );
  }
  if (result.delivery === "driver" && result.to) {
    const sms = result.channel === "sms";
    return (
      <Sheet title={sms ? "Send it from your phone" : "Send it from your email"} onClose={onClose}>
        <p className="rounded-xl bg-surface p-3 text-[15px]">{result.text}</p>
        <ActionLink
          href={
            sms
              ? smsUrl(result.to, result.text, phone())
              : mailtoUrl(result.to, "Your delivery", result.text)
          }
          onClick={() => setTimeout(onClose, 500)}
        >
          <MessageSquare className="h-4 w-4" aria-hidden />
          {sms ? "Open Messages" : "Open email"}
        </ActionLink>
        <Action variant="secondary" onClick={onClose}>
          Cancel
        </Action>
      </Sheet>
    );
  }
  return (
    <Sheet title="Not sent" onClose={onClose}>
      <p className="lede">{result.reason ?? "This message could not be sent."}</p>
      <Action onClick={onClose}>Close</Action>
    </Sheet>
  );
}

/**
 * "I'm here."
 *
 * Its own fact, apart from collecting or delivering: it is what the dispatcher's ETA is measured
 * against, and on a drop it tells the recipient the van is outside.
 */
export function ArriveButton({ stop, outbox }: { stop: DriverStop; outbox: Queue }) {
  const qc = useQueryClient();
  const arrive = useMutation({
    mutationFn: async () =>
      submit({
        id: attemptId(Date.now()),
        kind: "arrive",
        shipmentId: stop.shipmentId,
        bookingId: stop.bookingId,
        path: "/v1/driver/trip/arrive",
        body: { stopId: stop.tripStopId, location: await positionNow() },
        label: `Arrived at ${stop.address.suburb ?? stop.address.formatted}`,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: DRIVER_KEY }),
  });
  if (!stop.tripStopId || stop.done) return null;
  if (stop.tripStopStatus === "arrived")
    return <p className="alert-success">You are marked as here.</p>;
  if (stop.tripStopStatus !== "pending") return null;
  const waiting = outbox.some(
    (a) => a.kind === "arrive" && !a.stuck && a.body.stopId === stop.tripStopId,
  );
  if (waiting && !arrive.isPending)
    return <p className="alert-info">Your arrival is saved and waiting to be sent.</p>;
  return (
    <>
      <Action variant="secondary" busy={arrive.isPending} onClick={() => arrive.mutate()}>
        {stop.kind === "drop" ? "I've arrived, tell the recipient" : "I've arrived"}
      </Action>
      {arrive.error && <p className="alert-error">{say(arrive.error)}</p>}
    </>
  );
}

/** Work that was recorded but has not reached the office. Whether it is safe to leave differs. */
export function NotSentYet({
  what,
  result,
  onClose,
}: {
  what: string;
  result: Submitted;
  onClose: () => void;
}) {
  return (
    <Sheet title={result.saved ? "Saved on your phone" : "Keep this page open"} onClose={onClose}>
      <p className="lede">
        {result.saved
          ? `${what} is recorded. It will be sent when you have signal and this page is open.`
          : `${what} is recorded, but this phone would not store it. It will be sent when the signal is back, as long as you do not close this page.`}
      </p>
      <Action onClick={onClose}>OK</Action>
    </Sheet>
  );
}
