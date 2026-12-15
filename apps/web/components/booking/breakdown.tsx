import type { CustomerQuoteBreakdown } from "@delicate/contracts";
import { rands } from "@/lib/money";

/**
 * What the customer pays, line by line.
 *
 * Deliberately takes the customer projection rather than the full breakdown, so this component
 * cannot render the kilometres, our cost or our margin even by accident — they are not in the
 * type it is handed, and the engine never sends them.
 */
export function Breakdown({
  b,
  compact = false,
  figures = false,
  doc = false,
}: {
  b: CustomerQuoteBreakdown;
  compact?: boolean;
  /** Amounts in the app's figure face. Off on the public site, which keeps its mono. */
  figures?: boolean;
  /**
   * For a printed estimate or quotation: dark, weighted figures, and no total of its own,
   * because the document sets the total itself, once, under a rule.
   */
  doc?: boolean;
}) {
  const amount = doc ? "figure font-semibold" : figures ? "figure" : "font-mono";
  const label = doc ? "text-ink" : "text-[#3A3A3C]";
  const quiet = doc ? "doc-quiet" : "text-subtle";
  return (
    <div className="text-sm">
      {!compact && (
        <ul className={`divide-y ${doc ? "divide-black/[0.1]" : "divide-black/[0.06]"}`}>
          {b.lines.map((l) => (
            <li key={l.code} className="flex justify-between py-1.5">
              <span className={label}>{l.label}</span>
              <span className={amount}>{rands(l.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={`${compact ? "" : "mt-2 border-t border-line pt-2"} space-y-1`}>
        <div className={`flex justify-between ${quiet}`}>
          <span>Subtotal</span>
          <span className={amount}>{rands(b.subtotalCents)}</span>
        </div>
        {b.vatBps > 0 && (
          <div className={`flex justify-between ${quiet}`}>
            <span>VAT {b.vatBps / 100}%</span>
            <span className={amount}>{rands(b.vatCents)}</span>
          </div>
        )}
        {!doc && (
          <>
            <div className="flex justify-between text-base font-bold text-ink">
              <span>Total</span>
              <span className={amount}>{rands(b.totalCents)}</span>
            </div>
            <p className="text-xs text-muted">Includes collection and delivery.</p>
          </>
        )}
      </div>
    </div>
  );
}
