"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NavSection } from "./app-shell";

/**
 * Jump-to-anywhere, opened with Cmd/Ctrl+K or "/". It only searches the pages already in the
 * sidebar: no data leaves the browser and nothing is fetched, so it is instant and cannot show
 * a page the person is not allowed to open.
 */
export function CommandPalette({
  nav,
  open,
  onOpenChange,
}: {
  nav: NavSection[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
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

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return nav.flatMap((s) =>
      s.items
        .filter((i) => !q || i.label.toLowerCase().includes(q) || s.group.toLowerCase().includes(q))
        .map((item) => ({ item, group: s.group })),
    );
  }, [nav, query]);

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
        aria-label="Jump to a page"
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
            placeholder="Jump to a page"
            aria-label="Jump to a page"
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
          {results.map(({ item, group }, i) => (
            <li
              key={item.href}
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
              <span className="flex-1 font-medium">{item.label}</span>
              <span className="text-[12px] text-muted">{group}</span>
            </li>
          ))}
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-muted">No page matches that.</li>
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
