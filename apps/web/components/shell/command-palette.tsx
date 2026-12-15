"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NavSection } from "./app-shell";

/** A kind of record the box can find, and the rows found. */
export interface PaletteGroup {
  group: string;
  items: { href: string; label: string; meta?: string; icon: string }[];
}

/** "⌘K" on a Mac, "Ctrl K" everywhere else. Starts as the Mac form so the server and the
 * first client render agree, then settles once the browser is known. */
export function useShortcutLabel(): string {
  const [label, setLabel] = useState("⌘K");
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) setLabel("Ctrl K");
  }, []);
  return label;
}

/**
 * Jump-to-anywhere, opened with Cmd/Ctrl+K or "/".
 *
 * Pages come from the sidebar, so they are instant and never include a page the person cannot
 * open. Records (a waybill, a customer, a driver) come from `searchRecords`, which asks the
 * engine; the console passes one, and the engine decides what each role may see.
 */
export function CommandPalette({
  nav,
  open,
  onOpenChange,
  searchRecords,
}: {
  nav: NavSection[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchRecords?: (q: string) => Promise<PaletteGroup[]>;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [records, setRecords] = useState<PaletteGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    const t = setTimeout(() => input.current?.focus(), 0);
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      document.body.style.overflow = "";
    };
  }, [open]);

  // Records are fetched a beat after the typing stops, and a slow answer to an old query is
  // dropped rather than painted over a newer one.
  useEffect(() => {
    const q = query.trim();
    if (!searchRecords || q.length < 2) {
      setRecords([]);
      setSearching(false);
      return;
    }
    let live = true;
    setSearching(true);
    const t = setTimeout(() => {
      searchRecords(q)
        .then((groups) => live && setRecords(groups.filter((g) => g.items.length)))
        .catch(() => live && setRecords([]))
        .finally(() => live && setSearching(false));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, searchRecords]);

  const pages = useMemo(() => {
    const q = query.trim().toLowerCase();
    // A section's tabs are pages in their own right, so each is offered by name, with the
    // section it sits in shown beside it.
    return nav.flatMap((s) =>
      s.items
        .flatMap((i) =>
          i.tabs?.length
            ? i.tabs.map((t) => ({
                item: { href: t.href, label: t.label, icon: i.icon },
                group: t.label === i.label ? s.group : i.label,
              }))
            : [{ item: { href: i.href, label: i.label, icon: i.icon }, group: s.group }],
        )
        .filter(
          (x) => !q || x.item.label.toLowerCase().includes(q) || x.group.toLowerCase().includes(q),
        ),
    );
  }, [nav, query]);

  // One list for the keyboard: matching pages first (at most a few once records are in), then
  // each kind of record under its own heading.
  const results = useMemo(() => {
    const shownPages = records.length ? pages.slice(0, 4) : pages;
    return [
      ...shownPages.map((p) => ({ ...p, heading: "Pages", meta: p.group })),
      ...records.flatMap((g) =>
        g.items.map((item) => ({
          item: { href: item.href, label: item.label, icon: item.icon },
          group: g.group,
          heading: g.group,
          meta: item.meta ?? "",
        })),
      ),
    ];
  }, [pages, records]);

  useEffect(() => setCursor(0), [query]);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  if (!open) return null;

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]">
      <button
        type="button"
        aria-label="Close search"
        onClick={() => onOpenChange(false)}
        className="animate-fade-in absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="animate-fade-in relative w-full max-w-lg overflow-hidden rounded-2xl border border-black/[0.08] bg-white/95 shadow-[0_24px_64px_-12px_rgb(10_10_10/0.25)] backdrop-blur-xl"
      >
        <div className="flex items-center gap-3 border-b border-black/[0.06] px-4">
          <span className="material-symbols-outlined text-[20px] text-muted" aria-hidden="true">
            search
          </span>
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onOpenChange(false);
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              } else if (e.key === "Enter" && results[cursor]) {
                e.preventDefault();
                go(results[cursor].item.href);
              }
            }}
            placeholder={
              searchRecords ? "Search shipments, customers, drivers or pages" : "Jump to a page"
            }
            aria-label={searchRecords ? "Search" : "Jump to a page"}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={results[cursor] ? `command-${cursor}` : undefined}
            className="h-14 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted"
          />
          <kbd className="kbd">esc</kbd>
        </div>
        <ul
          ref={list}
          id="command-results"
          role="listbox"
          className="max-h-[50vh] overflow-y-auto p-2"
        >
          {results.map(({ item, heading, meta }, i) => [
            (i === 0 || results[i - 1]!.heading !== heading) &&
            (records.length > 0 || searching) ? (
              <li
                key={`h-${heading}`}
                role="presentation"
                className="label-mini px-3 pb-1 pt-3 text-[10px] first:pt-1"
              >
                {heading}
              </li>
            ) : null,
            <li
              key={`${heading}-${item.href}`}
              id={`command-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === cursor}
              onMouseMove={() => setCursor(i)}
              onClick={() => go(item.href)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] ${
                i === cursor ? "bg-black/[0.05] text-ink" : "text-subtle"
              }`}
            >
              <span
                className={`material-symbols-outlined text-[19px] ${i === cursor ? "text-brand-pink" : "text-muted"}`}
                aria-hidden="true"
              >
                {item.icon}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
              <span className="max-w-[45%] truncate text-[12px] text-muted">{meta}</span>
            </li>,
          ])}
          {searching && results.length > 0 && (
            <li role="presentation" className="px-3 py-2 text-xs text-muted">
              Searching records…
            </li>
          )}
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-muted">
              {searching ? "Searching…" : "Nothing matches that."}
            </li>
          )}
        </ul>
        <div className="flex items-center gap-4 border-t border-black/[0.06] bg-canvas/60 px-4 py-2.5 text-[12px] text-muted">
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> to move
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↵</kbd> to open
          </span>
        </div>
      </div>
    </div>
  );
}
