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
}: {
  b: CustomerQuoteBreakdown;
  compact?: boolean;
  /** Amounts in the app's figure face. Off on the public site, which keeps its mono. */
  figures?: boolean;
}) {
  const amount = figures ? "figure" : "font-mono";
  return (
    <div className="text-sm">
      {!compact && (
        <ul className="divide-y divide-black/[0.06]">
          {b.lines.map((l) => (
            <li key={l.code} className="flex justify-between py-1.5">
              <span className="text-[#3A3A3C]">{l.label}</span>
              <span className={amount}>{rands(l.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={`${compact ? "" : "mt-2 border-t border-line pt-2"} space-y-1`}>
        <div className="flex justify-between text-subtle">
          <span>Subtotal</span>
          <span className={amount}>{rands(b.subtotalCents)}</span>
        </div>
        {b.vatBps > 0 && (
          <div className="flex justify-between text-subtle">
            <span>VAT {b.vatBps / 100}%</span>
            <span className={amount}>{rands(b.vatCents)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-bold text-ink">
          <span>Total</span>
          <span className={amount}>{rands(b.totalCents)}</span>
        </div>
        <p className="text-xs text-muted">Includes collection and delivery.</p>
      </div>
    </div>
  );
}
