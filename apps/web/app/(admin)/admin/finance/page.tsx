"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { FinanceOverview } from "@delicate/contracts";
import { api } from "@/lib/api";
import { rands } from "@/lib/money";
import { PageHeader, Panel } from "@/components/ui";

/**
 * Finance at a glance: what we hold, whose it is, what we earned, what is due, and whether the
 * month is covered.
 *
 * Every figure comes from `/v1/admin/finance/overview`, which adds up the ledger, the treasury,
 * payments and billing on the server. The page only lays them out; the one thing it works out
 * itself is how wide to draw each part of the cash bar.
 */
export default function FinanceOverviewPage() {
  const q = useQuery({
    queryKey: ["admin", "finance", "overview"],
    queryFn: () => api<FinanceOverview>("/v1/admin/finance/overview"),
    refetchInterval: 60_000,
  });
  const o = q.data;
  const month = o
    ? new Date(`${o.period}-01T12:00:00Z`).toLocaleDateString("en-ZA", {
        month: "long",
        year: "numeric",
      })
    : "";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Overview"
        lede={
          o
            ? `${month} to date. Read from the ledger and the treasury; nothing on this page moves money.`
            : "Read from the ledger and the treasury; nothing on this page moves money."
        }
        actions={
          <>
            <Link href="/admin/payments" className="btn btn-secondary">
              Payments
            </Link>
            <Link href="/admin/reconciliation" className="btn btn-secondary">
              Reconcile
            </Link>
          </>
        }
      />

      {q.isError && <p className="alert-error">Could not load the finance overview.</p>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Headline
          question="What do we hold?"
          label="Cash"
          value={o && rands(o.cash.totalCents)}
          note={
            o &&
            `${rands(o.cash.bankCents)} in the bank, ${rands(o.cash.clearingCents)} still clearing`
          }
        />
        <Headline
          question="Whose is it?"
          label="Customers' wallets"
          value={o && rands(o.customerMoney.walletBalancesCents)}
          note="Held for customers until a delivery settles. Not revenue."
        />
        <Headline
          question="What have we earned?"
          label={`Revenue in ${o ? month.split(" ")[0] : "the month"}`}
          value={o && rands(o.earned.revenueCents)}
          note={
            o &&
            `Ex VAT, from settled deliveries. Last month ${rands(o.earned.previousRevenueCents)}.`
          }
        />
        <Headline
          question="What is ours to plan with?"
          label="Free cash"
          value={o && rands(o.freeCashCents)}
          tone={o && o.freeCashCents < 0 ? "bad" : undefined}
          note="Cash less customer wallets, VAT and what drivers are owed."
        />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <Panel title="Where the cash sits" description="Each part of the bar is a ledger balance.">
          <div className="px-5 pb-5">
            {o ? <CashBar o={o} /> : <div className="skeleton h-28" />}
          </div>
        </Panel>

        <Panel
          title="Is the month covered?"
          description="Margin earmarked against this month's bills"
          actions={
            <Link href="/admin/treasury" className="link-quiet text-sm">
              Treasury
            </Link>
          }
        >
          <div className="px-5 pb-5">
            {o ? <Health o={o} /> : <div className="skeleton h-28" />}
          </div>
        </Panel>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Panel title="This month" description="Recognised in the ledger">
          <dl className="divide-y divide-black/[0.06]">
            <Line label="Revenue (ex VAT)" value={o && rands(o.earned.revenueCents)} />
            <Line
              label="Fuel, driver pay and rewards"
              value={o && less(o.earned.deliveryCostsCents)}
            />
            <Line label="Delivery margin" value={o && rands(o.earned.marginCents)} strong />
            <Line label="Overheads paid" value={o && less(o.earned.overheadsCents)} />
          </dl>
        </Panel>

        <Panel
          title="Owed to us"
          actions={
            <Link href="/admin/billing" className="link-quiet text-sm">
              Billing
            </Link>
          }
        >
          <dl className="divide-y divide-black/[0.06]">
            <Line
              label="Postpaid usage not yet paid"
              value={o && rands(o.customerMoney.receivableCents)}
            />
            <Line
              label="Open invoices"
              value={o && rands(o.customerMoney.invoicesOutstandingCents)}
            />
            <Line
              label="30 days or older"
              value={o && rands(o.customerMoney.overdueCents)}
              tone={o && o.customerMoney.overdueCents > 0 ? "bad" : undefined}
            />
          </dl>
        </Panel>

        <Panel
          title="Owed by us"
          actions={
            <Link href="/admin/payments" className="link-quiet text-sm">
              Payments
            </Link>
          }
        >
          <dl className="divide-y divide-black/[0.06]">
            <Line label="VAT to SARS" value={o && rands(o.owed.vatCents)} />
            <Line label="Driver earnings" value={o && rands(o.owed.driverEarningsCents)} />
            <Line label="Fuel cards" value={o && rands(o.owed.fuelCardsCents)} />
            <Line
              label="Proposed, waiting on a person"
              value={o && rands(o.owed.proposalsAwaitingCents)}
              tone={o && o.owed.proposalsAwaitingCents > 0 ? "warn" : undefined}
            />
          </dl>
        </Panel>
      </div>

      <Panel
        title="Coming up"
        description="Debit orders, soonest first, and how much margin is already set aside for each"
      >
        <table className="table-base">
          <thead>
            <tr>
              <th>Bill</th>
              <th>Due</th>
              <th className="text-right">Amount</th>
              <th className="text-right">Set aside</th>
              <th className="text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {o?.upcoming.map((u) => (
              <tr key={`${u.name}-${u.dueDay}`}>
                <td>
                  {u.name}
                  {u.vendor && <span className="ml-2 text-xs text-muted">{u.vendor}</span>}
                </td>
                <td className="text-muted">day {u.dueDay}</td>
                <td className="figure text-right">{rands(u.amountCents)}</td>
                <td className="figure text-right">{rands(u.fundedCents)}</td>
                <td className="text-right">
                  {u.covered ? (
                    <span className="chip chip-good">Covered</span>
                  ) : (
                    <span className="chip chip-bad">
                      Short {rands(u.amountCents - u.fundedCents)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {o && o.upcoming.length === 0 && (
              <tr>
                <td colSpan={5} className="table-empty">
                  No debit orders set up. Add them as obligations on the treasury page.
                </td>
              </tr>
            )}
            {!o && (
              <tr>
                <td colSpan={5}>
                  <div className="skeleton h-5" />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

/** A cost shown as a subtraction, without a minus in front of nothing. */
function less(cents: number): string {
  return cents > 0 ? `- ${rands(cents)}` : rands(0);
}

const TONE = {
  good: "text-[#1B7F4B]",
  warn: "text-[#8A5A12]",
  bad: "text-[#C13B73]",
} as const;

function Headline({
  question,
  label,
  value,
  note,
  tone,
}: {
  question: string;
  label: string;
  value: ReactNode;
  note: ReactNode;
  tone?: keyof typeof TONE;
}) {
  return (
    <div className="panel p-5">
      <p className="text-xs text-muted">{question}</p>
      <p className="mt-3 text-[13px] font-medium">{label}</p>
      <div
        className={`figure mt-0.5 text-[28px] font-semibold leading-tight tracking-[-0.03em] ${
          tone ? TONE[tone] : "text-ink"
        }`}
      >
        {value ?? <span className="skeleton inline-block h-7 w-32 align-middle" />}
      </div>
      <p className="mt-1.5 text-xs text-muted">{note}</p>
    </div>
  );
}

function Line({
  label,
  value,
  strong,
  tone,
}: {
  label: string;
  value: ReactNode;
  strong?: boolean;
  tone?: keyof typeof TONE;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3 text-sm">
      <dt className={strong ? "font-medium" : "text-muted"}>{label}</dt>
      <dd className={`figure ${strong ? "font-semibold" : ""} ${tone ? TONE[tone] : ""}`}>
        {value ?? <span className="skeleton inline-block h-4 w-20" />}
      </dd>
    </div>
  );
}

/**
 * The cash, split by whose it is. Customer wallets first because they are the largest claim
 * and the one most often mistaken for income.
 */
function CashBar({ o }: { o: FinanceOverview }) {
  const parts = [
    {
      label: "Customers' wallets",
      cents: o.customerMoney.walletBalancesCents,
      colour: "bg-[#7C5CFF]",
    },
    { label: "VAT to SARS", cents: o.owed.vatCents, colour: "bg-[#8E8E93]" },
    { label: "Driver earnings", cents: o.owed.driverEarningsCents, colour: "bg-[#E84A8A]" },
    { label: "Fuel cards", cents: o.owed.fuelCardsCents, colour: "bg-[#C13B73]" },
    { label: "Free to plan with", cents: Math.max(0, o.freeCashCents), colour: "bg-[#1B7F4B]" },
  ];
  const whole = parts.reduce((s, p) => s + Math.max(0, p.cents), 0);
  return (
    <div>
      <div
        className="flex h-3 overflow-hidden rounded-full bg-[#EDEDF0]"
        role="img"
        aria-label="Cash by whose it is"
      >
        {whole > 0 &&
          parts
            .filter((p) => p.cents > 0)
            .map((p) => (
              <div
                key={p.label}
                className={p.colour}
                style={{ width: `${(p.cents / whole) * 100}%` }}
              />
            ))}
      </div>
      <ul className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-muted">
              <span className={`h-2 w-2 rounded-full ${p.colour}`} aria-hidden="true" />
              {p.label}
            </span>
            <span className="figure">{rands(p.cents)}</span>
          </li>
        ))}
      </ul>
      {o.freeCashCents < 0 && (
        <p className="mt-4 text-sm text-[#C13B73]">
          Claims on the cash are {rands(-o.freeCashCents)} more than the cash itself. Money still
          clearing or owed to us has to land before everything above can be paid.
        </p>
      )}
    </div>
  );
}

function Health({ o }: { o: FinanceOverview }) {
  const t = o.treasury;
  const label = t.healthScore >= 90 ? "Healthy" : t.healthScore >= 60 ? "Tight" : "At risk";
  const tone = t.healthScore >= 90 ? "good" : t.healthScore >= 60 ? "warn" : "bad";
  const pct =
    t.obligationsTotalCents === 0
      ? 100
      : (t.obligationsFundedCents / t.obligationsTotalCents) * 100;
  return (
    <div>
      <div className="flex items-baseline gap-3">
        <span
          className={`figure text-[40px] font-semibold leading-none tracking-[-0.04em] ${TONE[tone]}`}
        >
          {t.healthScore}
        </span>
        <span className={`text-sm font-medium ${TONE[tone]}`}>{label}</span>
      </div>
      <div className="mt-4 flex items-baseline justify-between text-xs">
        <span className="text-muted">Bills covered so far</span>
        <span className="figure">
          {rands(t.obligationsFundedCents)} of {rands(t.obligationsTotalCents)}
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-[#EDEDF0]">
        <div className="h-1.5 rounded-full bg-ink" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted">Still to find</dt>
          <dd className={`figure ${t.shortfallCents > 0 ? TONE.warn : ""}`}>
            {rands(t.shortfallCents)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Projected by month end</dt>
          <dd className="figure">{Math.round(t.projectedCoverageBps / 100)}%</dd>
        </div>
      </dl>
    </div>
  );
}
