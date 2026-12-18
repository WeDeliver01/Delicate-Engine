"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { goBack } from "@/lib/driver/nav";

/**
 * The shared pieces of the driver's screens.
 *
 * The same design system as the rest of the site, with two differences that come from where it is
 * used: everything is tall enough for a thumb in a moving day, and every text box is 16px,
 * because an iPhone zooms the page in on anything smaller and does not zoom back out.
 */
export const INPUT = "input px-4 py-3 text-base";

export function Screen({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-col gap-3 px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-4">
      {children}
    </main>
  );
}

export function BackBar({ title }: { title: string }) {
  return (
    <div className="-mx-2 flex items-center">
      <button
        type="button"
        onClick={goBack}
        aria-label="Back"
        className="flex h-12 items-center gap-1 rounded-xl pl-1 pr-3 text-ink active:bg-line"
      >
        <ChevronLeft className="h-6 w-6" aria-hidden />
        <h1 className="font-display text-xl font-extrabold tracking-tight">{title}</h1>
      </button>
    </div>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`panel p-4 ${className}`}>{children}</section>;
}

export function Action({
  children,
  onClick,
  variant = "primary",
  busy = false,
  disabled = false,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger";
  busy?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`btn btn-${variant} min-h-[52px] w-full px-4 text-[15px] ${
        variant === "primary" ? "" : "bg-white"
      } ${className}`}
    >
      {busy ? "One moment…" : children}
    </button>
  );
}

/** A link that looks like a button, for handing over to Maps, the dialler or Messages. */
export function ActionLink({
  children,
  href,
  variant = "primary",
  newTab = false,
  onClick,
}: {
  children: ReactNode;
  href: string;
  variant?: "primary" | "secondary";
  newTab?: boolean;
  onClick?: () => void;
}) {
  return (
    <a
      href={href}
      onClick={onClick}
      {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className={`btn btn-${variant} min-h-[52px] w-full px-4 text-[15px]`}
    >
      {children}
    </a>
  );
}

/**
 * A question or an answer, over the page, at thumb height.
 *
 * The browser's own dialog element, so focus, the Escape key and the back of the page being out
 * of reach are all handled by something that gets them right.
 */
export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="mx-auto mb-0 mt-auto w-full max-w-lg rounded-t-3xl bg-white p-0 text-ink backdrop:bg-black/40"
    >
      <div className="flex flex-col gap-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <h2 className="section-title">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
