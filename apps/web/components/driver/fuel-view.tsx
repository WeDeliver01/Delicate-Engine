"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FuelLog } from "@delicate/contracts";
import { ApiRequestError } from "@/lib/api";
import { engine } from "@/lib/driver/engine";
import { rands } from "@/lib/money";
import { goBack } from "@/lib/driver/nav";
import { decimal } from "./format";
import { Photos } from "./photos";
import { DRIVER_KEY } from "./use-day";
import { Action, BackBar, Card, INPUT, Screen } from "./ui";
import { say } from "./errors";

export function FuelView() {
  const qc = useQueryClient();
  const logs = useQuery({
    queryKey: [...DRIVER_KEY, "fuel"],
    queryFn: () => engine<FuelLog[]>("/v1/driver/fuel"),
  });
  const [litres, setLitres] = useState("");
  const [amount, setAmount] = useState("");
  const [odometer, setOdometer] = useState("");
  const [station, setStation] = useState("");
  const [receipt, setReceipt] = useState<string[]>([]);

  const volume = decimal(litres);
  const rand = decimal(amount);
  const km = odometer.trim() ? decimal(odometer) : null;
  const ready = !!volume && rand !== null && (!odometer.trim() || km !== null);

  /*
    Not through the outbox. The engine recognises a delivery it has seen before but not a fill-up,
    so retrying one that had landed would put the same slip in the books twice. With no signal the
    form stays as it is, and the driver checks the list below before pressing Save again.
  */
  const save = useMutation({
    mutationFn: () =>
      engine("/v1/driver/fuel", {
        waitMs: 45_000,
        json: {
          litres: volume,
          amountCents: Math.round((rand ?? 0) * 100),
          odometerKm: km,
          station: station.trim() || null,
          receiptDataUrl: receipt[0] ?? null,
        },
      }),
    // It may have landed and only the answer been lost, so show the driver what is there.
    onError: () => qc.invalidateQueries({ queryKey: DRIVER_KEY }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: DRIVER_KEY });
      goBack();
    },
  });

  return (
    <Screen>
      <BackBar title="Log fuel" />
      <Card className="flex flex-col gap-3">
        <p className="lede">The office loads your card. This keeps the books straight.</p>
        <div className="grid grid-cols-2 gap-3">
          <Text label="Litres" value={litres} onChange={setLitres} numeric />
          <Text label="Amount (R)" value={amount} onChange={setAmount} numeric />
        </div>
        <Text label="Odometer (optional)" value={odometer} onChange={setOdometer} numeric />
        <Text label="Station (optional)" value={station} onChange={setStation} />
        <Photos
          photos={receipt}
          onChange={setReceipt}
          max={1}
          label="Photograph the slip (optional)"
        />
        {save.error && (
          <p className="alert-error">
            {save.error instanceof ApiRequestError && save.error.status === 0
              ? "No answer, so this may or may not have saved. Check the list below before you press Save again."
              : say(save.error)}
          </p>
        )}
        <Action busy={save.isPending} disabled={!ready} onClick={() => save.mutate()}>
          Save
        </Action>
      </Card>
      <Card>
        <h2 className="section-title">Recent</h2>
        {logs.data?.length ? (
          <ul className="mt-2 divide-y divide-line">
            {logs.data.map((log) => (
              <li key={log.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                <span>
                  {new Date(log.createdAt).toLocaleDateString("en-ZA")}, {log.litres} L
                  {log.station ? `, ${log.station}` : ""}
                </span>
                <span className="figure font-semibold">{rands(log.amountCents)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lede mt-1">
            {logs.isLoading ? "Loading…" : logs.error ? say(logs.error) : "Nothing logged yet."}
          </p>
        )}
      </Card>
    </Screen>
  );
}

function Text({
  label,
  value,
  onChange,
  numeric = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  numeric?: boolean;
}) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      <input
        className={`${INPUT} mt-1.5`}
        value={value}
        inputMode={numeric ? "decimal" : "text"}
        maxLength={numeric ? 10 : 120}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
