"use client";

import { rands } from "@/lib/money";
import type { DriverMe } from "@/lib/driver/snapshot";
import { BackBar, Card, Screen } from "./ui";

/** What the office owes the driver. Paying it is finance's job, in the console. */
export function EarningsView({ me }: { me: DriverMe }) {
  return (
    <Screen>
      <BackBar title="Earnings" />
      <Card>
        <h2 className="label-mini">Owed to you</h2>
        <p className="figure mt-1 text-3xl font-extrabold">{rands(me.owedEarningsCents)}</p>
        <p className="lede mt-2">
          Adds up with every delivery you complete. The office pays it out on the agreed cycle.
        </p>
      </Card>
      <Card>
        <h2 className="label-mini">Fuel owed to your card</h2>
        <p className="figure mt-1 text-3xl font-extrabold">{rands(me.owedFuelCents)}</p>
        <p className="lede mt-2">
          Worked out from the distance you drove, or the planned route when your phone could not
          measure all of it. Finance loads it to your fuel card.
        </p>
      </Card>
    </Screen>
  );
}
