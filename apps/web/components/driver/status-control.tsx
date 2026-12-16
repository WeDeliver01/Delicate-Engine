"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DRIVER_SETTABLE_STATUSES,
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_TRANSITIONS,
  type DriverStop,
  type ShipmentStatus,
} from "@delicate/contracts";
import { attemptId } from "@delicate/contracts/driver";
import { submit } from "@/lib/driver/outbox";
import { positionNow } from "@/lib/driver/tracking";
import { DRIVER_KEY } from "./use-day";
import { Action, Card, INPUT, Sheet } from "./ui";
import { say } from "./errors";

/**
 * Move the parcel along. Only the statuses it can reach from where it is, from the same table the
 * engine checks against, so no button is offered that would be refused.
 */
export function StatusControl({ stop, waiting }: { stop: DriverStop; waiting: boolean }) {
  const qc = useQueryClient();
  const [holding, setHolding] = useState(false);
  const [note, setNote] = useState("");
  const current = stop.status;

  const change = useMutation({
    mutationFn: async ({ status, why }: { status: ShipmentStatus; why?: string }) =>
      submit({
        id: attemptId(Date.now()),
        kind: "status",
        shipmentId: stop.shipmentId,
        bookingId: stop.bookingId,
        path: "/v1/driver/status",
        body: {
          shipmentId: stop.shipmentId,
          status,
          note: why?.trim() || null,
          location: await positionNow(),
        },
        label: `${SHIPMENT_STATUS_LABELS[status]}: ${stop.waybill ?? ""}`,
      }),
    onSuccess: async () => {
      setHolding(false);
      setNote("");
      await qc.invalidateQueries({ queryKey: DRIVER_KEY });
    },
  });

  const reachable = current
    ? DRIVER_SETTABLE_STATUSES.filter(
        (to) => to !== current && SHIPMENT_TRANSITIONS[current].includes(to),
      )
    : [];
  if (!stop.shipmentId || stop.done || reachable.length === 0) return null;
  if (waiting && !change.isPending) return null;

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="section-title">Update the status</h2>
      {reachable.map((to) => (
        <Action
          key={to}
          variant={to === "out_for_delivery" ? "primary" : "secondary"}
          busy={change.isPending && change.variables.status === to}
          disabled={change.isPending}
          onClick={() => (to === "on_hold" ? setHolding(true) : change.mutate({ status: to }))}
        >
          {SHIPMENT_STATUS_LABELS[to]}
        </Action>
      ))}
      {reachable.includes("out_for_delivery") && (
        <p className="text-sm text-muted">
          Out for delivery lets the recipient follow you on the map.
        </p>
      )}
      {change.error && !holding && <p className="alert-error">{say(change.error)}</p>}

      {holding && (
        <Sheet title="What is holding it up?" onClose={() => setHolding(false)}>
          <p className="lede">The sender is told, so write what they would need to know.</p>
          <input
            className={INPUT}
            aria-label="What is holding it up?"
            value={note}
            maxLength={300}
            autoComplete="off"
            onChange={(e) => setNote(e.target.value)}
          />
          {change.error && <p className="alert-error">{say(change.error)}</p>}
          <Action
            busy={change.isPending}
            disabled={!note.trim()}
            onClick={() => change.mutate({ status: "on_hold", why: note })}
          >
            Put on hold
          </Action>
          <Action variant="secondary" onClick={() => setHolding(false)}>
            Cancel
          </Action>
        </Sheet>
      )}
    </Card>
  );
}
