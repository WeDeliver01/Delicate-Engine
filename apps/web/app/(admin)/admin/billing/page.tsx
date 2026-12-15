"use client";

import { Fragment, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgeingBucket, Invoice } from "@delicate/contracts";
import { api, ApiRequestError } from "@/lib/api";
import { dateOnly, rands } from "@/lib/money";
import { InvoiceDocument } from "@/components/billing/invoice-document";

/** Finance view of billing: run the month, credit mistakes, take payments, watch the ageing. */
const INVOICE_TONE = {
  draft: "chip-outline",
  issued: "chip-info",
  paid: "chip-good",
  void: "chip-neutral",
} as const;

const KIND_LABEL = {
  tax_invoice: "Tax invoice",
  invoice: "Invoice",
  credit_note: "Credit note",
} as const;

export default function AdminBilling() {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState(lastMonth());
  const [open, setOpen] = useState<string | null>(null);
  // The search box links here with ?invoice=<id>; open that one.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("invoice");
    if (id) setOpen(id);
  }, []);
  const onError = (e: unknown) => setError(e instanceof ApiRequestError ? e.message : String(e));
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["admin"] });

  const invoices = useQuery({
    queryKey: ["admin", "billing", "invoices"],
    queryFn: () => api<Invoice[]>("/v1/admin/billing/invoices?limit=100"),
    refetchInterval: 60_000,
  });
  const loaded = invoices.data !== undefined;
  useEffect(() => {
    // Once the list arrives, bring a linked invoice into view (not on every toggle).
    if (loaded && open)
      document.getElementById(`invoice-${open}`)?.scrollIntoView({ block: "center" });
  }, [loaded]);
  const ageing = useQuery({
    queryKey: ["admin", "billing", "ageing"],
    queryFn: () => api<AgeingBucket[]>("/v1/admin/billing/ageing"),
    refetchInterval: 60_000,
  });
  const run = useMutation({
    mutationFn: () =>
      api<Invoice[]>("/v1/admin/billing/monthly-runs", { method: "POST", json: { period } }),
    onSuccess: (made) => {
      invalidate();
      setError(made.length === 0 ? `No postpaid deliveries to invoice for ${period}.` : null);
    },
    onError,
  });

  const owed = ageing.data?.reduce((s, r) => s + r.totalCents, 0) ?? 0;

  return (
    <div className="space-y-6">
      {error && <p className="alert-error">{error}</p>}

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow mb-1.5">Finance</p>
          <h1 className="page-title">Billing</h1>
          <p className="text-sm text-muted">
            Prepaid bookings invoice themselves as they settle. Postpaid accounts are billed here,
            monthly.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <input
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="YYYY-MM"
            aria-label="Billing period"
            className="w-28 input py-1.5 font-mono"
          />
          <button
            onClick={() => run.mutate()}
            disabled={run.isPending || !/^\d{4}-\d{2}$/.test(period)}
            className="btn btn-primary btn-sm"
          >
            {run.isPending ? "Running…" : "Run monthly billing"}
          </button>
        </div>
      </header>

      <section className="panel">
        <div className="panel-head">
          <h2 className="section-title">Ageing</h2>
          <span className="figure text-sm">{rands(owed)} outstanding</span>
        </div>
        <table className="table-base">
          <thead>
            <tr>
              <th>Account</th>
              <th className="text-right">Current</th>
              <th className="text-right">1-30 days</th>
              <th className="text-right">31-60</th>
              <th className="text-right">60+</th>
              <th className="text-right">Total</th>
              <th>Limit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {ageing.data?.map((r) => (
              <tr key={r.accountId}>
                <td>{r.accountName}</td>
                <td className="text-right figure">{rands(r.currentCents)}</td>
                <td className="text-right figure">{rands(r.days30Cents)}</td>
                <td className="text-right figure">{rands(r.days60Cents)}</td>
                <td className="text-right figure text-[#C13B73]">{rands(r.days90PlusCents)}</td>
                <td className="text-right figure font-semibold">{rands(r.totalCents)}</td>
                <td>
                  {r.overLimit ? (
                    <span className="chip chip-bad">over {rands(r.creditLimitCents)}</span>
                  ) : (
                    <span className="text-xs text-muted">within {rands(r.creditLimitCents)}</span>
                  )}
                </td>
              </tr>
            ))}
            {ageing.data?.length === 0 && (
              <tr>
                <td colSpan={7} className="table-empty">
                  Nobody owes anything. Good day.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2 className="panel-head section-title">Documents</h2>
        <table className="table-base">
          <thead>
            <tr>
              <th>Number</th>
              <th>Kind</th>
              <th>Issued</th>
              <th>Due</th>
              <th className="text-right">Total</th>
              <th className="text-right">Outstanding</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {invoices.data?.map((inv) => (
              <Fragment key={inv.id}>
                <tr id={`invoice-${inv.id}`}>
                  <td>
                    <button
                      onClick={() => setOpen(open === inv.id ? null : inv.id)}
                      className="font-mono hover:underline"
                    >
                      {inv.number}
                    </button>
                  </td>
                  <td className="text-muted">{KIND_LABEL[inv.kind]}</td>
                  <td>{inv.issuedAt ? dateOnly(inv.issuedAt) : "-"}</td>
                  <td>{inv.dueAt ? dateOnly(inv.dueAt) : "-"}</td>
                  <td className="text-right figure">{rands(inv.totalCents)}</td>
                  <td className="text-right figure">
                    {inv.outstandingCents > 0 ? rands(inv.outstandingCents) : "-"}
                  </td>
                  <td>
                    <span className={`chip ${INVOICE_TONE[inv.status]}`}>
                      {inv.status[0]!.toUpperCase() + inv.status.slice(1)}
                    </span>
                  </td>
                </tr>
                {open === inv.id && (
                  <tr>
                    <td colSpan={7} className="bg-canvas px-5 py-4">
                      <Detail invoice={inv} onDone={invalidate} onError={onError} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {invoices.data?.length === 0 && (
              <tr>
                <td colSpan={7} className="table-empty">
                  No documents yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Detail({
  invoice,
  onDone,
  onError,
}: {
  invoice: Invoice;
  onDone: () => void;
  onError: (e: unknown) => void;
}) {
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [payRef, setPayRef] = useState("");

  const credit = useMutation({
    mutationFn: () =>
      api(`/v1/admin/billing/invoices/${invoice.id}/credit-notes`, {
        method: "POST",
        json: {
          reason,
          amountCents: amount ? Math.round(Number(amount) * 100) : undefined,
        },
      }),
    onSuccess: onDone,
    onError,
  });
  const pay = useMutation({
    mutationFn: () =>
      api(`/v1/admin/billing/invoices/${invoice.id}/payments`, {
        method: "POST",
        json: { amountCents: invoice.outstandingCents, reference: payRef },
      }),
    onSuccess: onDone,
    onError,
  });

  return (
    <div className="space-y-4">
      <InvoiceDocument invoice={invoice} />

      {invoice.outstandingCents > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input
            value={payRef}
            onChange={(e) => setPayRef(e.target.value)}
            placeholder="payment reference"
            className="flex-1 input py-1.5 font-mono"
          />
          <button
            disabled={payRef.trim().length < 2}
            onClick={() => pay.mutate()}
            className="btn btn-primary btn-sm"
          >
            Record {rands(invoice.outstandingCents)} received
          </button>
        </div>
      )}

      {invoice.kind !== "credit_note" && !invoice.creditedByInvoiceId && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="reason for the credit note"
            className="flex-1 input py-1.5"
          />
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="rands (blank = full)"
            className="w-36 input py-1.5 font-mono"
          />
          <button
            disabled={reason.trim().length < 3}
            onClick={() => credit.mutate()}
            className="btn btn-secondary btn-sm"
          >
            Issue credit note
          </button>
        </div>
      )}
      {invoice.creditedByInvoiceId && (
        <p className="text-sm text-muted">Already credited. An issued document is never edited.</p>
      )}
    </div>
  );
}

function lastMonth(): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
