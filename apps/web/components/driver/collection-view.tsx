"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverDay } from "@delicate/contracts";
import { attemptId, type Queue } from "@delicate/contracts/driver";
import { goBack } from "@/lib/driver/nav";
import { submit, type Submitted } from "@/lib/driver/outbox";
import { positionNow } from "@/lib/driver/tracking";
import { statusLabel } from "./format";
import { DRIVER_KEY } from "./use-day";
import { ArriveButton, NotSentYet, StopActions, StopDetails } from "./stop-details";
import { Action, BackBar, Card, Screen } from "./ui";
import { say } from "./errors";

/**
 * A collection. Keyed on the booking, because the driver loads every parcel in it together and
 * ticks them off together.
 */
export function CollectionView({ id, day, outbox }: { id: string; day: DriverDay; outbox: Queue }) {
  const qc = useQueryClient();
  const [unsent, setUnsent] = useState<Submitted | null>(null);
  const stop = [...day.stops, ...day.upcoming].find(
    (s) => s.kind === "collection" && s.bookingId === id,
  );
  const sending = outbox.some((a) => a.kind === "collect" && a.bookingId === id && !a.stuck);

  const collect = useMutation({
    mutationFn: async () =>
      submit({
        id: attemptId(Date.now()),
        kind: "collect",
        shipmentId: null,
        bookingId: id,
        path: "/v1/driver/collect",
        body: { bookingId: id, location: await positionNow() },
        label: `Collected ${stop?.bookingReference ?? ""}`.trim(),
      }),
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: DRIVER_KEY });
      if (result.landed) goBack();
      else setUnsent(result);
    },
  });

  if (!stop) return <Gone what="collection" />;
  const waiting = stop.shipments.filter((s) => s.status === "assigned" || s.status === "booked");

  return (
    <Screen>
      <BackBar title="Collection" />
      <StopDetails stop={stop} today={day.date} sending={sending} />
      <StopActions stop={stop} />
      <ArriveButton stop={stop} outbox={outbox} />
      <Card>
        <h2 className="section-title">What to load</h2>
        <ul className="mt-2 divide-y divide-line">
          {stop.shipments.map((s) => (
            <li key={s.shipmentId} className="flex items-center justify-between gap-3 py-2.5">
              <span className="font-mono text-sm">{s.waybill}</span>
              <span className="text-sm text-muted">{statusLabel(s.status)}</span>
            </li>
          ))}
        </ul>
        {collect.error && <p className="alert-error mt-3">{say(collect.error)}</p>}
        {sending && !collect.isPending ? (
          <p className="alert-info mt-3">
            Recorded on this phone and waiting to be sent. You can carry on with the deliveries.
          </p>
        ) : waiting.length > 0 ? (
          <Action className="mt-3" busy={collect.isPending} onClick={() => collect.mutate()}>
            {waiting.length === 1 ? "Collected it" : `Collected all ${waiting.length}`}
          </Action>
        ) : (
          <p className="alert-success mt-3">Everything here is loaded.</p>
        )}
      </Card>
      {unsent && (
        <NotSentYet
          what="The collection"
          result={unsent}
          onClose={() => {
            setUnsent(null);
            goBack();
          }}
        />
      )}
    </Screen>
  );
}

export function Gone({ what }: { what: string }) {
  return (
    <Screen>
      <BackBar title="Back to your day" />
      <p className="alert-info">
        This {what} is no longer on your list. Dispatch may have moved it to somebody else.
      </p>
    </Screen>
  );
}
