"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CommandPalette, useShortcutLabel, type PaletteGroup } from "./command-palette";
import { BrandDots } from "@/components/ui";

export interface NavItem {
  href: string;
  label: string;
  /** Material Symbols Outlined ligature, e.g. "local_shipping". */
  icon: string;
  /** Rendered as a count bubble on the right; hidden when zero or undefined. */
  badge?: number;
  /** Matched exactly rather than by prefix, for a section's own index route. */
  exact?: boolean;
  /**
   * The pages that live inside this entry. The sidebar shows the entry once; its pages appear
   * as a row of tabs above the content, so a section of six screens costs one line of
   * navigation instead of six.
   */
  tabs?: NavTab[];
}

export interface NavTab {
  href: string;
  label: string;
  badge?: number;
}

export interface NavSection {
  group: string;
  items: NavItem[];
}

/** One side of the portal / console switch at the top of the sidebar. */
export interface Workspace {
  href: string;
  label: string;
  icon: string;
}

/** Staff move between the two halves of the product from the top of the sidebar. */
export const WORKSPACES: Workspace[] = [
  { href: "/portal", label: "Portal", icon: "storefront" },
  { href: "/admin", label: "Console", icon: "tune" },
];

/**
 * The one shell both the portal and the ops console sit in.
 *
 * The sidebar is the same colour as the page, so the only things that stand out are the white
 * cards of content and the page you are on, which lifts out of the list as a card of its own
 * with a pink bar beside it. A slim bar along the top names where you are and holds the one
 * action worth having everywhere.
 *
 * `footer` is the slot at the bottom, holding the account switcher in the portal and the
 * signed-in user in the console. It lives down there because switching accounts is something
 * you do rarely and deliberately, and the top-left corner is worth more to the work itself.
 */
export function AppShell({
  home,
  title,
  subtitle,
  nav,
  footer,
  aside,
  workspaces,
  topAction,
  searchRecords,
  children,
}: {
  home: string;
  title: string;
  subtitle?: string;
  nav: NavSection[];
  footer: ReactNode;
  /** A quiet link above the footer. */
  aside?: ReactNode;
  /** Portal and console, for staff who use both. Shown as a segmented switch. */
  workspaces?: Workspace[];
  /** The action in the top bar, e.g. "Book a delivery". */
  topAction?: ReactNode;
  /** Record search for the jump-to box; pages are always searched. */
  searchRecords?: (q: string) => Promise<PaletteGroup[]>;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const shortcut = useShortcutLabel();

  // A tap inside the mobile drawer should close it; without this it stays open over the page
  // it just navigated to.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = "";
    };
  }, [open]);

  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const matches = (item: NavItem) =>
    item.exact
      ? pathname === item.href
      : under(item.href) || !!item.tabs?.some((t) => under(t.href));

  // The most specific match wins, so a detail page lights its own entry and not its parent's.
  const all = nav.flatMap((s) => s.items.map((item) => ({ item, group: s.group })));
  const current = all
    .filter((x) => matches(x.item))
    .sort((a, b) => b.item.href.length - a.item.href.length)[0];
  const isActive = (item: NavItem) => current?.item.href === item.href;
  // The tab you are on is the longest one that matches, for the same reason as above.
  const tabs = current?.item.tabs;
  const currentTab = tabs
    ?.filter((t) => under(t.href))
    .sort((a, b) => b.href.length - a.href.length)[0];

  const alerts = all.find((x) => x.item.href.endsWith("/notifications"))?.item;

  const sidebar = (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex h-16 shrink-0 items-center px-5">
        <Link href={home} className="flex items-center gap-2" aria-label={`${title} home`}>
          <span className="whitespace-nowrap font-display text-[16px] font-semibold tracking-[-0.03em] text-ink">
            Delicate Courier
          </span>
          <BrandDots size="sm" />
        </Link>
      </div>

      {workspaces && workspaces.length > 1 && (
        <div
          role="tablist"
          aria-label="Workspace"
          className="mx-3 mb-1 grid grid-cols-2 gap-1 rounded-lg bg-black/[0.05] p-1"
        >
          {workspaces.map((w) => {
            const on = pathname === w.href || pathname.startsWith(`${w.href}/`);
            return (
              <Link
                key={w.href}
                role="tab"
                aria-selected={on}
                href={w.href}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] font-semibold transition-colors ${
                  on
                    ? "bg-white text-ink shadow-[0_1px_2px_rgb(10_10_10/0.08)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  {w.icon}
                </span>
                {w.label}
              </Link>
            );
          })}
        </div>
      )}

      {subtitle && !workspaces && (
        <p className="label-mini -mt-3 mb-1 truncate px-5 text-[10px]">{subtitle}</p>
      )}

      {/* The links scroll; the footer stays put, so the account you are acting as is always
          visible however far down the navigation you have gone. */}
      <nav
        aria-label={title}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]"
      >
        {nav.map((section) => (
          <div key={section.group} className="mt-4 first:mt-2">
            <p className="label-mini px-3 pb-1 text-[10px]">{section.group}</p>
            <ul className="grid gap-0.5">
              {section.items.map((item) => {
                const active = isActive(item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`relative flex items-center gap-3 rounded-lg px-3 py-[7px] text-[13.5px] font-medium transition-colors ${
                        active
                          ? "bg-white text-ink shadow-[0_1px_2px_rgb(10_10_10/0.06)] ring-1 ring-black/[0.06] before:absolute before:inset-y-2 before:-left-3 before:w-[3px] before:rounded-r before:bg-brand-pink"
                          : "text-subtle hover:bg-black/[0.04] hover:text-ink"
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined text-[18px] leading-none ${
                          active ? "text-brand-pink" : "text-muted"
                        }`}
                        aria-hidden="true"
                      >
                        {item.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.badge ? (
                        <span className="figure grid min-w-5 place-items-center rounded-full bg-brand-pink px-1.5 text-[10px] font-semibold leading-[18px] text-white">
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="grid gap-1 border-t border-black/[0.06] p-3">
        {aside && <div className="px-3 pb-1">{aside}</div>}
        {footer}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[264px_1fr]">
      <aside className="sticky top-0 hidden h-screen border-r border-black/[0.06] lg:block print:hidden">
        {sidebar}
      </aside>

      {/* Mobile: the same sidebar, as a drawer over the page. */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
            className="animate-fade-in absolute inset-0 bg-ink/40"
          />
          <div className="animate-fade-in absolute inset-y-0 left-0 w-72 shadow-2xl">{sidebar}</div>
        </div>
      )}

      <div className="min-w-0">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-black/[0.06] bg-canvas/90 px-4 backdrop-blur-md md:h-16 md:px-8 print:hidden">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
            aria-expanded={open}
            className="-ml-1 rounded-lg p-2 text-ink hover:bg-black/[0.05] lg:hidden"
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              menu
            </span>
          </button>
          <Link href={home} className="flex items-center gap-2 lg:hidden">
            <span className="font-display text-[15px] font-semibold tracking-[-0.03em] text-ink">
              Delicate
            </span>
            <BrandDots size="sm" />
          </Link>
          {current && (
            <p className="hidden min-w-0 items-center gap-2 truncate text-[13px] lg:flex">
              <span className="label-mini text-[11px]">{current.group}</span>
              <span className="text-black/20" aria-hidden="true">
                /
              </span>
              {currentTab && currentTab.label !== current.item.label ? (
                <>
                  <span className="truncate text-subtle">{current.item.label}</span>
                  <span className="text-black/20" aria-hidden="true">
                    /
                  </span>
                  <span className="truncate font-medium text-ink">{currentTab.label}</span>
                </>
              ) : (
                <span className="truncate font-medium text-ink">{current.item.label}</span>
              )}
            </p>
          )}
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setSearching(true)}
            aria-label="Jump to a page"
            className="flex items-center gap-2 rounded-lg p-2 text-subtle transition-colors hover:bg-black/[0.05] hover:text-ink md:w-60 md:border md:border-black/[0.08] md:bg-white md:px-3 md:py-1.5 md:shadow-[0_1px_2px_rgb(10_10_10/0.04)] md:hover:bg-white md:hover:border-black/[0.14]"
          >
            <span
              className="material-symbols-outlined text-[20px] md:text-[18px]"
              aria-hidden="true"
            >
              search
            </span>
            <span className="hidden flex-1 text-left text-[13px] text-muted md:block">
              {searchRecords ? "Search…" : "Jump to…"}
            </span>
            <kbd className="kbd hidden md:inline-flex">{shortcut}</kbd>
          </button>
          {alerts && (
            <Link
              href={alerts.href}
              aria-label={`${alerts.label}${alerts.badge ? `, ${alerts.badge} new` : ""}`}
              className="relative rounded-lg p-2 text-subtle transition-colors hover:bg-black/[0.05] hover:text-ink"
            >
              <span className="material-symbols-outlined text-[21px]" aria-hidden="true">
                notifications
              </span>
              {alerts.badge ? (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-pink ring-2 ring-canvas" />
              ) : null}
            </Link>
          )}
          {topAction}
        </header>

        <CommandPalette
          nav={nav}
          open={searching}
          onOpenChange={setSearching}
          searchRecords={searchRecords}
        />
        {current && tabs && tabs.length > 1 && (
          <nav
            aria-label={current.item.label}
            className="border-b border-black/[0.06] bg-canvas print:hidden"
          >
            <ul className="mx-auto flex max-w-[1400px] gap-1 overflow-x-auto px-4 [scrollbar-width:none] md:px-8">
              {tabs.map((t) => {
                const on = currentTab?.href === t.href;
                return (
                  <li key={t.href} className="shrink-0">
                    <Link
                      href={t.href}
                      aria-current={on ? "page" : undefined}
                      className={`relative flex items-center gap-2 px-3 py-3 text-[13.5px] font-medium transition-colors after:absolute after:inset-x-3 after:-bottom-px after:h-[2px] after:rounded-full ${
                        on
                          ? "text-ink after:bg-brand-pink"
                          : "text-subtle after:bg-transparent hover:text-ink"
                      }`}
                    >
                      {t.label}
                      {t.badge ? (
                        <span className="figure grid min-w-5 place-items-center rounded-full bg-brand-pink px-1.5 text-[10px] font-semibold leading-[18px] text-white">
                          {t.badge > 99 ? "99+" : t.badge}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:py-8 md:px-8 md:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * The bottom-of-sidebar identity block: who you are, which account you are acting as, and a
 * popover to change it. One control, because "who am I" and "who am I acting as" are the same
 * question to the person asking it.
 */
export function IdentityFooter({
  name,
  meta,
  accounts,
  activeAccountId,
  onSwitch,
  newAccountHref,
  actions,
}: {
  name: string;
  meta: string;
  accounts?: { id: string; name: string }[];
  activeAccountId?: string | null;
  onSwitch?: (id: string) => void;
  newAccountHref?: string;
  actions?: { label: string; href?: string; onClick?: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const initials =
    name
      .split(/\s+/)
      .filter((w) => /^[\p{L}\p{N}]/u.test(w))
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?";

  const item =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-canvas";

  return (
    <div ref={box} className="relative">
      {open && (
        <div className="animate-fade-in absolute bottom-full left-0 z-50 mb-2 w-full min-w-60 rounded-xl border border-black/[0.08] bg-white p-1 shadow-ambient-hover">
          {accounts && accounts.length > 0 && (
            <>
              <p className="label-mini px-2.5 py-1.5">Accounts</p>
              <ul className="max-h-56 overflow-y-auto">
                {accounts.map((a) => (
                  <li key={a.id}>
                    <button
                      onClick={() => {
                        onSwitch?.(a.id);
                        setOpen(false);
                      }}
                      className={`${item} ${a.id === activeAccountId ? "font-medium text-ink" : "text-subtle"}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{a.name}</span>
                      {a.id === activeAccountId && (
                        <span
                          className="material-symbols-outlined text-[17px] text-brand-pink"
                          aria-hidden="true"
                        >
                          check
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {newAccountHref && (
                <Link
                  href={newAccountHref}
                  onClick={() => setOpen(false)}
                  className={`${item} text-ink`}
                >
                  <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                    add
                  </span>
                  Add an account
                </Link>
              )}
              {actions && actions.length > 0 && <hr className="my-1 border-black/[0.06]" />}
            </>
          )}
          {actions?.map((a) =>
            a.href ? (
              <Link
                key={a.label}
                href={a.href}
                onClick={() => setOpen(false)}
                className={`${item} text-subtle hover:text-ink`}
              >
                {a.label}
              </Link>
            ) : (
              <button
                key={a.label}
                onClick={() => {
                  a.onClick?.();
                  setOpen(false);
                }}
                className={`${item} text-subtle hover:text-ink`}
              >
                {a.label}
              </button>
            ),
          )}
        </div>
      )}

      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Account menu"
        className="flex w-full items-center gap-3 rounded-lg border border-black/[0.07] bg-white px-3 py-2 text-left shadow-[0_1px_2px_rgb(10_10_10/0.04)] transition-colors hover:border-black/15"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-[#FCEEF4] text-[11px] font-bold text-[#C13B73]">
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-ink">{name}</span>
          <span className="block truncate text-xs text-muted">{meta}</span>
        </span>
        <span className="material-symbols-outlined text-[18px] text-muted" aria-hidden="true">
          unfold_more
        </span>
      </button>
    </div>
  );
}
