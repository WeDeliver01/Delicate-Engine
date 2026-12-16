import { Inject, Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  accounts,
  bookings,
  invoiceLines,
  invoices,
  memberships,
  serviceLevels,
  settlements,
  shipments,
  users,
  walletHolds,
} from "@delicate/db";
import { ENV, type Env } from "../../config/env.js";
import { DbService } from "../../infra/db.module.js";
import { PushResult, toPushOrder, type BookingFacts, type PushOrder } from "./order-mapping.js";

const TIMEOUT_MS = 10_000;
/** Their limit on one request. */
const MAX_ORDERS = 200;

/**
 * Puts bookings into the MindMyBusiness books as orders.
 *
 * Always sends what the booking is now, read from the database, never what an event said it was.
 * Events retry and can arrive late or out of order; sending current state means the last push is
 * right whichever one it was. Orders are keyed on the booking id, so a repeat updates in place.
 */
@Injectable()
export class MindMyBusinessService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly dbs: DbService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(MindMyBusinessService.name);
  }

  get enabled(): boolean {
    return Boolean(this.env.MMB_ORDERS_URL && this.env.MMB_PUSH_KEY);
  }

  /** Throws when anything was not accepted, so the outbox brings it back. */
  async push(bookingIds: string[], changedAt: Date): Promise<void> {
    if (!this.enabled) return;
    const ids = [...new Set(bookingIds)];
    for (let i = 0; i < ids.length; i += MAX_ORDERS) {
      const orders: PushOrder[] = [];
      for (const id of ids.slice(i, i + MAX_ORDERS)) {
        const facts = await this.facts(id);
        if (facts) orders.push(toPushOrder(facts, changedAt));
      }
      if (orders.length > 0) await this.send(orders);
    }
  }

  private async send(orders: PushOrder[]): Promise<void> {
    const res = await fetch(this.env.MMB_ORDERS_URL!, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.env.MMB_PUSH_KEY!}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ orders }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = (body as { error?: { message?: string } } | null)?.error?.message;
      throw new Error(`MindMyBusiness answered HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
    }
    const result = PushResult.safeParse(body);
    if (!result.success) throw new Error("MindMyBusiness sent back a reply we could not read");
    const problems = result.data.problems ?? [];
    if (problems.length > 0) {
      const first = problems[0]!;
      const number = orders[first.index]?.number ?? first.id;
      throw new Error(
        `MindMyBusiness refused ${problems.length} of ${orders.length} order(s); ` +
          `${number}: ${first.message}`,
      );
    }
    this.logger.info(
      {
        orders: orders.map((o) => ({ number: o.number, status: o.status })),
        new: result.data.new,
        changed: result.data.changed,
        entriesPosted: result.data.entries_posted,
      },
      "bookings sent to MindMyBusiness",
    );
  }

  private async facts(bookingId: string): Promise<BookingFacts | null> {
    const db = this.dbs.db;
    const [row] = await db
      .select({
        booking: bookings,
        account: accounts,
        holdStatus: walletHolds.status,
        serviceLevelName: serviceLevels.name,
      })
      .from(bookings)
      .innerJoin(accounts, eq(accounts.id, bookings.accountId))
      .leftJoin(walletHolds, eq(walletHolds.id, bookings.holdId))
      .leftJoin(serviceLevels, eq(serviceLevels.code, bookings.serviceLevelCode))
      .where(eq(bookings.id, bookingId));
    // A refused attempt is kept as a row but was never an order.
    if (!row || row.booking.status.startsWith("rejected_")) return null;
    const { booking, account } = row;

    const drops = await db.$count(shipments, eq(shipments.bookingId, bookingId));
    const settled = await db
      .select({
        shipmentId: settlements.shipmentId,
        revenueCents: settlements.revenueCents,
        vatCents: settlements.vatCents,
      })
      .from(settlements)
      .where(and(eq(settlements.bookingId, bookingId), isNull(settlements.reversedAt)));
    const netVatCents = settled.reduce((s, r) => s + r.vatCents, 0);

    return {
      bookingId,
      reference: booking.reference,
      createdAt: booking.createdAt,
      cancelled: booking.status === "cancelled",
      billingMode: account.billingMode,
      totalCents: booking.totalCents,
      vatCents: (booking.breakdown as { vatCents: number }).vatCents,
      charged: row.holdStatus === "captured",
      invoicePaid: await this.invoicePaid(
        settled.filter((s) => s.revenueCents > 0).map((s) => s.shipmentId),
      ),
      // Only once every drop has a settlement is the sum the price of the whole booking.
      netCents:
        settled.length === drops
          ? settled.reduce((s, r) => s + r.revenueCents, 0) + netVatCents
          : null,
      netVatCents: settled.length === drops ? netVatCents : null,
      serviceLevelCode: booking.serviceLevelCode,
      serviceLevelName: row.serviceLevelName ?? booking.serviceLevelCode,
      drops,
      // Who pays, not who receives: a recipient's details are not the books' business.
      customer: {
        name: account.name,
        email: account.billingEmail ?? (await this.ownerEmail(account.id)),
      },
    };
  }

  private async invoicePaid(shipmentIds: string[]): Promise<boolean> {
    if (shipmentIds.length === 0) return false;
    const rows = await this.dbs.db
      .selectDistinct({ shipmentId: invoiceLines.shipmentId })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(
        and(
          inArray(invoiceLines.shipmentId, shipmentIds),
          eq(invoices.status, "paid"),
          inArray(invoices.kind, ["invoice", "tax_invoice"]),
        ),
      );
    return rows.length === shipmentIds.length;
  }

  private async ownerEmail(accountId: string): Promise<string | null> {
    const [row] = await this.dbs.db
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.accountId, accountId), eq(memberships.role, "customer_owner")))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    return row?.email ?? null;
  }
}
