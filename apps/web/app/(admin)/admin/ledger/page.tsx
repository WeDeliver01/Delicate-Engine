"use client";

import { useQuery } from "@tanstack/react-query";
import type { AccountBalance, Journal, LedgerAccount } from "@delicate/contracts";
import { api } from "@/lib/api";
import { dateTime, rands } from "@/lib/money";
import { PageHeader, Panel } from "@/components/ui";

/** Plain names, grouped the way an accountant reads a trial balance. */
const ACCOUNTS: { group: string; accounts: [LedgerAccount, string][] }[] = [
  {
    group: "Cash and customers",
    accounts: [
      ["BANK", "Bank"],
      ["CASH_CLEARING", "Cash clearing"],
      ["CUSTOMER_RECEIVABLE", "Customer receivables"],
      ["CUSTOMER_PREPAID_LIABILITY", "Customer wallets (prepaid)"],
    ],
  },
  {
    group: "Revenue and tax",
    accounts: [
      ["REVENUE", "Delivery revenue"],
      ["VAT_OUTPUT", "VAT output"],
    ],
  },
  {
    group: "Costs and payables",
    accounts: [
      ["FUEL_EXPENSE", "Fuel"],
      ["FUEL_PAYABLE", "Fuel cards payable"],
      ["DRIVER_EARNINGS_EXPENSE", "Driver pay"],
      ["DRIVER_EARNINGS_PAYABLE", "Driver earnings payable"],
      ["LOYALTY_EXPENSE", "Rewards (cashback)"],
      ["OPERATING_EXPENSE", "Overheads"],
    ],
  },
  { group: "Corrections", accounts: [["ADJUSTMENTS", "Adjustments"]] },
];
const LABEL = new Map(ACCOUNTS.flatMap((g) => g.accounts));
const label = (a: string) => LABEL.get(a as LedgerAccount) ?? a.replace(/_/g, " ").toLowerCase();

/**
 * The books, shown in debit and credit columns rather than as signed numbers: the ledger stores
 * debits positive and credits negative, and splitting them is the only arithmetic done here.
 */
export default function AdminLedger() {
  const tb = useQuery({
    queryKey: ["admin", "ledger", "trial-balance"],
    queryFn: () =>
      api<{ rows: AccountBalance[]; totalCents: number }>("/v1/admin/ledger/trial-balance"),
    refetchInterval: 20_000,
  });
  const journals = useQuery({
    queryKey: ["admin", "ledger", "journals"],
    queryFn: () => api<{ items: Journal[] }>("/v1/admin/ledger/journals?limit=40"),
    refetchInterval: 20_000,
  });

  const balanced = tb.data?.totalCents === 0;
  const byAccount = new Map<string, number>();
  for (const r of tb.data?.rows ?? [])
    byAccount.set(r.account, (byAccount.get(r.account) ?? 0) + r.balanceCents);
  const debits = [...byAccount.values()].filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const credits = -[...byAccount.values()].filter((v) => v < 0).reduce((s, v) => s + v, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Ledger"
        lede="Every journal the engine has posted, and the balance of each account. Append-only: corrections are new journals, never edits."
        actions={
          tb.data && (
            <span className={`chip ${balanced ? "chip-good" : "chip-bad"}`}>
              {balanced ? "Books balance" : `Out by ${rands(tb.data.totalCents)}, investigate`}
            </span>
          )
        }
      />

      <Panel title="Trial balance" description="Balances across every owner, as of now">
        <table className="table-base">
          <thead>
            <tr>
              <th>Account</th>
              <th className="text-right">Debit</th>
              <th className="text-right">Credit</th>
            </tr>
          </thead>
          {ACCOUNTS.map((g) => {
            const rows = g.accounts.filter(([a]) => (byAccount.get(a) ?? 0) !== 0);
            if (rows.length === 0) return null;
            return (
              <tbody key={g.group} className="divide-y divide-black/[0.06]">
                <tr>
                  <td colSpan={3} className="label-mini bg-canvas/60 !py-2">
                    {g.group}
                  </td>
                </tr>
                {rows.map(([a, name]) => {
                  const v = byAccount.get(a) ?? 0;
                  return (
                    <tr key={a}>
                      <td>{name}</td>
                      <td className="figure text-right">{v > 0 ? rands(v) : ""}</td>
                      <td className="figure text-right">{v < 0 ? rands(-v) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
          <tfoot>
            <tr className="border-t border-black/[0.1] font-medium">
              <td>Total</td>
              <td className="figure text-right">{rands(debits)}</td>
              <td className="figure text-right">{rands(credits)}</td>
            </tr>
          </tfoot>
        </table>
        {tb.data && byAccount.size === 0 && <p className="table-empty">No journals yet.</p>}
      </Panel>

      <Panel title="Journals" description="Newest first">
        <ul className="divide-y divide-black/[0.06] text-sm">
          {journals.data?.items.map((j) => (
            <li key={j.id} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{j.description}</span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  <span className="chip chip-outline">{j.kind.replace(/_/g, " ")}</span>
                  {dateTime(j.occurredAt)}
                </span>
              </div>
              <table className="mt-2 w-full text-xs">
                <tbody>
                  {j.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="py-0.5">{label(l.account)}</td>
                      <td className="py-0.5 text-muted">
                        {l.ownerType === "company"
                          ? ""
                          : `${l.ownerType} ${l.ownerId?.slice(0, 8)}`}
                      </td>
                      <td className="figure w-28 py-0.5 text-right">
                        {l.amountCents > 0 ? rands(l.amountCents) : ""}
                      </td>
                      <td className="figure w-28 py-0.5 text-right">
                        {l.amountCents < 0 ? rands(-l.amountCents) : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </li>
          ))}
          {journals.data?.items.length === 0 && <li className="table-empty">No journals yet.</li>}
        </ul>
      </Panel>
    </div>
  );
}
