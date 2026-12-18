import { z } from "zod";

/**
 * The shape MindMyBusiness takes orders in, and the rules for turning a booking into one.
 *
 * Pure on purpose: what reaches somebody's books is decided here, so it can be read and tested
 * without a database or a network.
 */

/** Amounts are rand as strings, VAT included, which is how their documentation sends them. */
export interface PushOrder {
  id: string;
  number: string;
  created_at: string;
  updated_at: string;
  status: "pending" | "paid" | "partially_refunded" | "refunded" | "cancelled";
  currency: "ZAR";
  total: string;
  tax: string;
  shipping: string;
  refunded: string;
  customer: { name: string; email?: string };
  items: { name: string; sku: string; quantity: number; unit_price: string; total: string }[];
}

/** A 200 can still refuse individual orders, and says so only in `problems`. */
export const PushResult = z.object({
  received: z.number(),
  saved: z.number(),
  new: z.number(),
  changed: z.number(),
  entries_posted: z.number(),
  problems: z
    .array(z.object({ id: z.string(), index: z.number(), message: z.string() }))
    .nullable(),
});
export type PushResult = z.infer<typeof PushResult>;

export interface BookingFacts {
  bookingId: string;
  reference: string;
  createdAt: Date;
  cancelled: boolean;
  billingMode: "prepaid" | "postpaid";
  totalCents: number;
  vatCents: number;
  /** The wallet hold was captured: a prepaid customer has actually been charged. */
  charged: boolean;
  /** Every delivery on the booking sits on a monthly invoice that has been paid in full. */
  invoicePaid: boolean;
  /** What the settlements still charge, once waived drops are taken off. Null before any. */
  netCents: number | null;
  netVatCents: number | null;
  serviceLevelCode: string;
  serviceLevelName: string;
  drops: number;
  customer: { name: string; email: string | null };
}

export function toPushOrder(b: BookingFacts, changedAt: Date): PushOrder {
  const { status, totalCents, vatCents, refundedCents } = money(b);
  const total = rand(totalCents);
  return {
    id: b.bookingId,
    number: b.reference,
    created_at: sast(b.createdAt),
    updated_at: sast(changedAt),
    status,
    currency: "ZAR",
    total,
    tax: rand(vatCents),
    // Delivery is the thing sold, so it is the item. Counting it as shipping too would double it.
    shipping: "0.00",
    refunded: rand(refundedCents),
    customer: {
      name: b.customer.name,
      ...(b.customer.email ? { email: b.customer.email } : {}),
    },
    // One line, not one per drop: a booking is priced as a whole, and splitting it would invent
    // per-drop prices nobody quoted.
    items: [
      {
        name: `${b.serviceLevelName} delivery (${b.drops} ${b.drops === 1 ? "drop" : "drops"})`,
        sku: b.serviceLevelCode,
        quantity: 1,
        unit_price: total,
        total,
      },
    ],
  };
}

function money(b: BookingFacts): {
  status: PushOrder["status"];
  totalCents: number;
  vatCents: number;
  refundedCents: number;
} {
  const full = { totalCents: b.totalCents, vatCents: b.vatCents, refundedCents: 0 };

  if (b.billingMode === "postpaid") {
    /*
      A monthly account is "charged" at booking only against its credit limit. No money has
      arrived, so it is not paid until the invoice is. A waived drop was never paid for either,
      so it comes off what is owed instead of showing as a refund.
    */
    if (b.cancelled) return { status: "cancelled", ...full };
    const owed = {
      totalCents: b.netCents ?? b.totalCents,
      vatCents: b.netVatCents ?? b.vatCents,
      refundedCents: 0,
    };
    if (b.totalCents > 0 && owed.totalCents === 0) return { status: "cancelled", ...full };
    return { status: b.invoicePaid || b.totalCents === 0 ? "paid" : "pending", ...owed };
  }

  if (b.cancelled) {
    return b.charged
      ? { status: "refunded", ...full, refundedCents: b.totalCents }
      : { status: "cancelled", ...full };
  }
  // A job priced at R0 has no hold to capture, and nothing left to pay.
  if (b.totalCents === 0) return { status: "paid", ...full };
  if (!b.charged) {
    // Every drop given back before the booking was charged: the hold was released, nothing
    // was ever taken, and nothing ever will be.
    return { status: b.netCents === 0 ? "cancelled" : "pending", ...full };
  }
  const refundedCents = Math.max(0, b.totalCents - (b.netCents ?? b.totalCents));
  if (refundedCents === 0) return { status: "paid", ...full };
  return {
    status: refundedCents >= b.totalCents ? "refunded" : "partially_refunded",
    ...full,
    refundedCents,
  };
}

/** Cents to "1150.00" without going through a float. */
export function rand(cents: number): string {
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  return `${cents < 0 ? "-" : ""}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Local time with its offset. South Africa has no daylight saving, and a UTC timestamp would
 * put a booking made just after midnight on the day before, or in the month before.
 */
export function sast(at: Date): string {
  return `${new Date(at.getTime() + 2 * 3_600_000).toISOString().slice(0, 19)}+02:00`;
}
