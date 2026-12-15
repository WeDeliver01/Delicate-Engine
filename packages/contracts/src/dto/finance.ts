import { z } from "zod";
import { Bps, Cents } from "../money.js";

/**
 * The finance overview: five questions, each answered by the ledger or the treasury rather than
 * by arithmetic in a browser.
 *
 * 1. What money do we hold?            `cash`
 * 2. How much of it is someone else's? `customerMoney`, `owed`
 * 3. What have we earned?              `earned`
 * 4. What is about to go out?          `upcoming`
 * 5. Are we healthy?                   `treasury`, `freeCashCents`
 *
 * Customer wallet balances are a liability, never revenue: a top-up is the customer's money
 * until a delivery settles against it, so it is shown beside the cash it sits in, not in
 * `earned`. Amounts are integer cents and positive unless the field says otherwise.
 */
export const FinanceOverview = z.object({
  /** YYYY-MM, the calendar month (UTC, as the treasury counts it) `earned` covers. */
  period: z.string(),
  asOf: z.string().datetime(),
  cash: z.object({
    /** What has landed in the operating account. */
    bankCents: Cents,
    /** Received from customers and not yet reconciled to the bank. */
    clearingCents: Cents,
    totalCents: Cents,
  }),
  customerMoney: z.object({
    /** Prepaid wallet balances: held for customers, owed back to them until spent. */
    walletBalancesCents: Cents,
    /** Postpaid usage not yet paid: owed to us. */
    receivableCents: Cents,
    /** Issued invoices still open, and the part of it 30 days or more past issue. */
    invoicesOutstandingCents: Cents,
    overdueCents: Cents,
  }),
  owed: z.object({
    vatCents: Cents,
    driverEarningsCents: Cents,
    fuelCardsCents: Cents,
    totalCents: Cents,
    /** Payment proposals waiting for a person to approve or record. Part of the above. */
    proposalsAwaitingCents: Cents,
  }),
  /**
   * Cash less customer wallets and everything owed out: what the business can plan with.
   * May be negative, and then it says so plainly.
   */
  freeCashCents: z.number().int(),
  earned: z.object({
    /** Delivery revenue ex VAT recognised this period. */
    revenueCents: Cents,
    /** Fuel, driver pay and loyalty recognised against those deliveries. */
    deliveryCostsCents: Cents,
    marginCents: z.number().int(),
    /** Overheads paid to vendors this period. */
    overheadsCents: Cents,
    previousRevenueCents: Cents,
  }),
  treasury: z.object({
    healthScore: z.number().int().min(0).max(100),
    obligationsTotalCents: Cents,
    obligationsFundedCents: Cents,
    shortfallCents: Cents,
    projectedCoverageBps: Bps,
  }),
  upcoming: z.array(
    z.object({
      name: z.string(),
      vendor: z.string(),
      dueDay: z.number().int(),
      amountCents: Cents,
      fundedCents: Cents,
      covered: z.boolean(),
    }),
  ),
});
export type FinanceOverview = z.infer<typeof FinanceOverview>;
