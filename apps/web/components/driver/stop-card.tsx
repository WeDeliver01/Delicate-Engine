"use client";

import type { DriverStop } from "@delicate/contracts";
import { pendingFor, type Queue } from "@delicate/contracts/driver";
import { Chip } from "@/components/ui";
import { openView } from "@/lib/driver/nav";
import { statusLabel } from "./format";
import { Card } from "./ui";

export const stopKey = (s: DriverStop) => `${s.kind}:${s.shipmentId ?? s.bookingId}`;

/** One stop on the list. The whole card is the button. */
export function StopCard({
  stop,
  queue,
  later = false,
}: {
  stop: DriverStop;
  queue: Queue;
  later?: boolean;
}) {
  const collection = stop.kind === "collection";
  const sending = pendingFor(
    queue.filter((a) => !a.stuck),
    { shipmentId: stop.shipmentId, bookingId: collection ? stop.bookingId : null },
  );
  return (
    <button
      type="button"
      onClick={() =>
        openView(
          collection
            ? { name: "collection", id: stop.bookingId }
            : { name: "drop", id: stop.shipmentId! },
        )
      }
      className="text-left"
    >
      <Card className={`active:bg-[#FAFAF9] ${stop.done ? "opacity-60" : ""}`}>
        <div className="flex items-center justify-between gap-3">
          <StopChip stop={stop} sending={!!sending} />
          <span className="font-mono text-xs text-muted">
            {stop.waybill ?? stop.bookingReference}
          </span>
        </div>
        <h2 className="section-title mt-2">
          {stop.address.suburb ?? stop.address.city ?? (collection ? "Collection" : "Delivery")}
        </h2>
        <p className="mt-0.5 text-[15px] leading-snug text-[#3A3631]">{stop.address.formatted}</p>
        {stop.contact && <p className="mt-1.5 text-sm text-muted">{stop.contact.name}</p>}
        {stop.instructions && !later && (
          <p className="mt-1.5 text-sm italic text-[#3A3631]">{stop.instructions}</p>
        )}
        {stop.changed && !stop.done && (
          <p className="mt-2 text-sm font-semibold text-[#C13B73]">
            Changed since you were assigned. Open it before you set off.
          </p>
        )}
        {!later && !stop.done && (
          <span className="btn btn-primary mt-4 min-h-12 w-full">
            {collection ? "Open this collection" : "Open this drop"}
          </span>
        )}
      </Card>
    </button>
  );
}

export function StopChip({ stop, sending }: { stop: DriverStop; sending: boolean }) {
  if (sending) return <Chip tone="info">Waiting to send</Chip>;
  if (stop.kind === "collection") {
    const n = stop.shipments.length;
    return (
      <Chip tone={stop.done ? "good" : "warn"}>
        {stop.done ? "Collected" : "Collect"} · {n} parcel{n === 1 ? "" : "s"}
      </Chip>
    );
  }
  const tone =
    stop.status === "delivered"
      ? "good"
      : stop.status === "failed"
        ? "bad"
        : stop.status === "out_for_delivery"
          ? "info"
          : "neutral";
  return <Chip tone={tone}>{statusLabel(stop.status)}</Chip>;
}
