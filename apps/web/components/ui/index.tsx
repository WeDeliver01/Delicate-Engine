"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

/**
 * The shared vocabulary for the portal and the ops console.
 *
 * White cards on a cool canvas, Geist headings, compact buttons that turn pink, expressed
 * once so a screen is assembled from the design system rather than from hex codes. The classes themselves live in `globals.css`.
 */

/** The three dots that end the wordmark: pink, yellow, purple. */
export function BrandDots({
  className = "",
  size = "md",
}: {
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const dot =
    size === "sm" ? "h-[6px] w-[6px]" : size === "lg" ? "h-[10px] w-[10px]" : "h-[7px] w-[7px]";
  const gap = size === "lg" ? "gap-1.5" : "gap-1";
  return (
    <span aria-hidden="true" className={`flex ${gap} ${className}`}>
      <span className={`${dot} rounded-full bg-brand-pink`} />
      <span className={`${dot} rounded-full bg-brand-yellow`} />
      <span className={`${dot} rounded-full bg-brand-purple`} />
    </span>
  );
}

export function Wordmark({ href = "/", subtitle }: { href?: string; subtitle?: string }) {
  return (
    <Link href={href} className="flex shrink-0 items-center gap-2.5">
      <span className="whitespace-nowrap font-display text-[16px] font-semibold tracking-[-0.03em] text-ink">
        Delicate Courier
      </span>
      <BrandDots size="sm" />
      {subtitle && <span className="text-xs text-muted">{subtitle}</span>}
    </Link>
  );
}

/** Page heading with the marketing site's eyebrow / title / lede rhythm. */
export function PageHeader({
  eyebrow,
  title,
  lede,
  actions,
}: {
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {lede && <p className="lede mt-1.5">{lede}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  footer,
  className = "",
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <div className="panel-head">
          <div>
            {title && <h2 className="section-title">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
      {footer && <div className="panel-note">{footer}</div>}
    </section>
  );
}

/** A single number worth looking at. `tone` colours the figure, not the card. */
export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "good" | "warn" | "bad";
}) {
  const colour =
    tone === "good"
      ? "text-[#1B7F4B]"
      : tone === "warn"
        ? "text-[#8A5A12]"
        : tone === "bad"
          ? "text-[#C13B73]"
          : "text-ink";
  return (
    <div className="panel p-5">
      <div className="text-[13px] font-medium text-muted">{label}</div>
      <div
        className={`figure mt-1.5 text-[26px] font-semibold leading-tight tracking-[-0.03em] ${colour}`}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}

const CHIP_TONES = {
  neutral: "chip-neutral",
  good: "chip-good",
  warn: "chip-warn",
  bad: "chip-bad",
  info: "chip-info",
  outline: "chip-outline",
} as const;

export function Chip({
  tone = "neutral",
  children,
}: {
  tone?: keyof typeof CHIP_TONES;
  children: ReactNode;
}) {
  return <span className={`chip ${CHIP_TONES[tone]}`}>{children}</span>;
}

/** Said in the same voice everywhere: what is missing, and what to do about it. */
export function Empty({ children, icon = "inbox" }: { children: ReactNode; icon?: string }) {
  return (
    <div className="panel flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-canvas">
        <span className="material-symbols-outlined text-[22px] text-muted" aria-hidden="true">
          {icon}
        </span>
      </span>
      <div className="max-w-sm text-sm text-subtle">{children}</div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="checkbox mt-0.5"
      />
      <span>
        {label}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** Errors and confirmations, in one voice rather than five. */
export function Notice({
  tone,
  children,
}: {
  tone: "error" | "success" | "info";
  children: ReactNode;
}) {
  if (!children) return null;
  const cls =
    tone === "error" ? "alert-error" : tone === "success" ? "alert-success" : "alert-info";
  return <p className={cls}>{children}</p>;
}

/**
 * An identifier to be copied rather than read.
 *
 * Shown in the mono face for the same reason a waybill is: these are compared character by
 * character, and a 0 that might be an O costs somebody an afternoon. The button exists
 * because the alternative is selecting a code by hand and losing a character off the end.
 */
export function CopyField({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Denied clipboard permission, or an insecure origin. The value is on screen and
      // selectable either way, so there is nothing to recover from and nothing to say.
    }
  }

  return (
    <div className="block min-w-0">
      <span className="field-label">{label}</span>
      <div className="mt-1.5 flex items-center gap-2">
        <code className="font-mono min-w-0 flex-1 truncate rounded-lg border border-black/[0.08] bg-canvas px-3 py-2 text-[13px] text-ink">
          {value}
        </code>
        <button type="button" onClick={copy} className="btn btn-secondary btn-sm shrink-0">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

/**
 * A quiet "i" that explains something, for a label that should not need explaining.
 *
 * Hover alone would be the obvious build and the wrong one: there is no hover on a phone, and
 * a tooltip a keyboard cannot reach is a tooltip some people simply never get. So this is a
 * real button -- it opens on click, on Enter, and on focus, and on hover as well for a mouse.
 *
 * It stops the click from travelling, because these sit inside `<label>`s where a stray click
 * would quietly change the thing the person was only asking about.
 */
export function InfoHint({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="flex h-4 w-4 items-center justify-center rounded-full border border-line text-[10px] leading-none text-muted transition-colors hover:border-ink hover:text-ink"
      >
        i
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute left-1/2 top-6 z-20 w-56 -translate-x-1/2 rounded-xl border border-line bg-white p-3 text-left text-xs font-normal leading-snug text-subtle shadow-ambient-hover transition-opacity group-hover:opacity-100 ${
          open ? "opacity-100" : "opacity-0"
        }`}
      >
        {children}
      </span>
    </span>
  );
}
