import { Injectable } from "@nestjs/common";
import type { FinanceOverview, LedgerAccount } from "@delicate/contracts";
import { Clock } from "../../infra/clock.js";
import { LedgerService } from "../ledger/ledger.service.js";
import { TreasuryService, periodOf } from "../treasury/treasury.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { InvoiceService } from "../billing/invoice.service.js";

/**
 * The finance overview, assembled from the modules that own each number.
 *
 * Nothing here is stored and nothing is estimated: balances and period movements come from the
 * ledger, funding from the treasury, open proposals from payments and receivables from billing.
 * This service only adds them up, so the page that shows them never has to.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly treasury: TreasuryService,
    private readonly payments: PaymentsService,
    private readonly invoices: InvoiceService,
    private readonly clock: Clock,
  ) {}

  async overview(): Promise<FinanceOverview> {
    const now = this.clock.now();
    const period = periodOf(now);
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));

    const [balances, thisMonth, lastMonth, dash, payables, ageing] = await Promise.all([
      this.ledger.accountTotals(),
      this.ledger.movementBetween(start, next),
      this.ledger.movementBetween(prev, start),
      this.treasury.dashboard(period),
      this.payments.payables(),
      this.invoices.ageing(),
    ]);
    const debit = (m: Partial<Record<LedgerAccount, number>>, a: LedgerAccount) => m[a] ?? 0;
    const credit = (m: Partial<Record<LedgerAccount, number>>, a: LedgerAccount) => -(m[a] ?? 0);

    const bankCents = debit(balances, "BANK");
    const clearingCents = debit(balances, "CASH_CLEARING");
    const cashTotal = bankCents + clearingCents;
    const walletBalancesCents = credit(balances, "CUSTOMER_PREPAID_LIABILITY");
    const vatCents = credit(balances, "VAT_OUTPUT");
    const driverEarningsCents = credit(balances, "DRIVER_EARNINGS_PAYABLE");
    const fuelCardsCents = credit(balances, "FUEL_PAYABLE");
    const owedTotal = vatCents + driverEarningsCents + fuelCardsCents;

    const revenueCents = credit(thisMonth, "REVENUE");
    const deliveryCostsCents =
      debit(thisMonth, "FUEL_EXPENSE") +
      debit(thisMonth, "DRIVER_EARNINGS_EXPENSE") +
      debit(thisMonth, "LOYALTY_EXPENSE");

    return {
      period,
      asOf: now.toISOString(),
      cash: { bankCents, clearingCents, totalCents: cashTotal },
      customerMoney: {
        walletBalancesCents,
        receivableCents: debit(balances, "CUSTOMER_RECEIVABLE"),
        invoicesOutstandingCents: ageing.reduce((s, r) => s + r.totalCents, 0),
        overdueCents: ageing.reduce(
          (s, r) => s + r.days30Cents + r.days60Cents + r.days90PlusCents,
          0,
        ),
      },
      owed: {
        vatCents,
        driverEarningsCents,
        fuelCardsCents,
        totalCents: owedTotal,
        proposalsAwaitingCents: payables.committedCents,
      },
      freeCashCents: cashTotal - walletBalancesCents - owedTotal,
      earned: {
        revenueCents,
        deliveryCostsCents,
        marginCents: revenueCents - deliveryCostsCents,
        overheadsCents: debit(thisMonth, "OPERATING_EXPENSE"),
        previousRevenueCents: credit(lastMonth, "REVENUE"),
      },
      treasury: {
        healthScore: dash.healthScore,
        obligationsTotalCents: dash.obligationsTotalCents,
        obligationsFundedCents: dash.obligationsFundedCents,
        shortfallCents: dash.shortfallCents,
        projectedCoverageBps: dash.projectedCoverageBps,
      },
      upcoming: dash.upcomingDebitOrders.map((o) => ({
        name: o.name,
        vendor: o.vendor,
        dueDay: o.dueDay,
        amountCents: o.amountCents,
        fundedCents: o.fundedCents,
        covered: o.covered,
      })),
    };
  }
}
