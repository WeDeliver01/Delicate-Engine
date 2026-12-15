"use client";

import Link from "next/link";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CompanyTaxProfile, Quote } from "@delicate/contracts";
import { api } from "@/lib/api";
import { rands } from "@/lib/money";
import { Breakdown } from "@/components/booking/breakdown";

/**
 * One quote as a document the customer can print, save as a PDF or email on.
 *
 * Deliberately not just the breakdown panel from the booking form: a quote that leaves our
 * site has to stand on its own, so it carries who we are, what exactly was priced, and when
 * the price stops being valid.
 */
export default function QuoteDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const quote = useQuery({
    queryKey: ["quote", id],
    queryFn: () => api<Quote>(`/v1/account/quotes/${id}`),
  });

  // The account-scoped endpoint, not the public one: a quote the customer may pay against
  // carries our bank details, and the public endpoint strips those for exactly that reason.
  const company = useQuery({
    queryKey: ["account", "company"],
    queryFn: () => api<CompanyTaxProfile>("/v1/account/quotes/company"),
  });

  if (quote.isLoading) return <p className="lede">Loading…</p>;
  if (quote.error) return <p className="alert-error">{(quote.error as Error).message}</p>;
  const q = quote.data;
  if (!q) return null;

  const expired = q.status === "expired" || Date.parse(q.expiresAt) < Date.now();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/portal/quotes" className="link-quiet text-xs">
          ← All quotes
        </Link>
        <div className="flex gap-2">
          <button onClick={() => window.print()} className="btn btn-secondary btn-sm">
            Download as PDF
          </button>
          {!expired && (
            <Link href={`/portal/book?quote=${q.id}`} className="btn btn-primary btn-sm">
              Turn into a booking
            </Link>
          )}
        </div>
      </div>

      <article className="mx-auto max-w-[210mm] rounded-xl border border-line bg-white p-8 doc print:max-w-none print:rounded-none print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-ink pb-4">
          <div>
            <div className="font-display text-xl font-extrabold tracking-tight">
              {company.data?.legalName ?? "Delicate Courier"}
            </div>
            {company.data && (
              <>
                <div className="mt-1 doc-quiet">{company.data.address.formatted}</div>
                <div className="doc-quiet">
                  {company.data.email} · {company.data.phone}
                </div>
                {company.data.vatNumber && (
                  <div className="doc-quiet">VAT no. {company.data.vatNumber}</div>
                )}
              </>
            )}
          </div>
          <div className="text-right">
            <div className="font-display text-lg font-bold tracking-wide">QUOTATION</div>
            <div className="figure mt-1 text-xl font-extrabold">{q.reference ?? "-"}</div>
            {q.label && <div className="mt-0.5 doc-quiet">{q.label}</div>}
            <div className="mt-1 doc-quiet">
              Issued {new Date(q.createdAt).toLocaleDateString("en-ZA")}
            </div>
            <div className={expired ? "text-[#C13B73]" : "doc-quiet"}>
              {expired ? "Expired " : "Valid until "}
              {new Date(q.expiresAt).toLocaleString("en-ZA")}
            </div>
          </div>
        </header>

        <section className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-black/[0.12] p-3.5 print:rounded-none">
            <p className="doc-label">Collect from</p>
            <p className="mt-1">{q.request.collection.address.formatted}</p>
            {q.request.collection.contact && (
              <p className="mt-0.5 doc-quiet">
                {q.request.collection.contact.name} · {q.request.collection.contact.phone}
              </p>
            )}
          </div>
          <div className="rounded-xl border border-black/[0.12] p-3.5 print:rounded-none">
            <p className="doc-label">Service</p>
            <p className="mt-1 font-medium">
              {q.serviceLevelCode.charAt(0).toUpperCase() +
                q.serviceLevelCode.slice(1).replace(/_/g, " ")}
            </p>
            <p className="doc-quiet">
              {q.request.drops.length} {q.request.drops.length === 1 ? "delivery" : "deliveries"}
            </p>
          </div>
          {company.data?.bank.accountNumber && (
            <div className="rounded-xl border border-black/[0.12] p-3.5 sm:col-span-2 print:rounded-none">
              <p className="doc-label">Banking details</p>
              <p className="mt-1 doc-quiet">
                {company.data.bank.bankName} · {company.data.bank.accountName}
              </p>
              <p className="figure doc-quiet">
                {company.data.bank.accountNumber} · branch {company.data.bank.branchCode}
              </p>
              {q.paymentReference && (
                <p className="mt-1 text-[12px] doc-quiet">
                  Use <span className="figure">{q.paymentReference}</span> as your payment
                  reference.
                </p>
              )}
            </div>
          )}
        </section>

        <section className="mt-5">
          <h2 className="doc-label">Deliveries</h2>
          <table className="mt-2 w-full border-collapse text-left">
            <thead>
              <tr className="doc-label border-y border-black/[0.12]">
                <th className="py-1.5 pr-2 font-semibold">#</th>
                <th className="py-1.5 pr-2 font-semibold">Deliver to</th>
                <th className="py-1.5 pr-2 font-semibold">Recipient</th>
                <th className="py-1.5 text-right font-semibold">Parcels</th>
              </tr>
            </thead>
            <tbody>
              {q.request.drops.map((d, i) => (
                <tr key={i} className="border-b border-black/[0.08]">
                  <td className="py-1.5 pr-2 doc-quiet">{i + 1}</td>
                  <td className="py-1.5 pr-2">{d.address.formatted}</td>
                  <td className="py-1.5 pr-2">
                    {d.recipient?.name ?? <span className="doc-quiet">To be confirmed</span>}
                  </td>
                  <td className="figure py-1.5 text-right">
                    {d.parcels.reduce((n, p) => n + p.quantity, 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="mt-5 sm:w-1/2 sm:ml-auto">
          <Breakdown doc b={q.breakdown} />
          <div className="mt-3 flex items-center justify-between border-t-2 border-ink pt-2.5">
            <span className="text-base font-bold">Total</span>
            <span className="figure text-xl font-extrabold">{rands(q.breakdown.totalCents)}</span>
          </div>
          <p className="doc-quiet mt-1 text-right text-[12px]">Includes collection and delivery.</p>
        </section>

        <footer className="mt-6 border-t border-line pt-3 text-[11.5px] leading-relaxed doc-quiet">
          This quotation is based on the addresses and parcels listed above and the rate card in
          force at the time of issue. It is valid until the date shown; after that the delivery must
          be priced again. Prices are in South African Rand.
        </footer>
      </article>
    </div>
  );
}
