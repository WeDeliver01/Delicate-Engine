"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AdminSearchResult } from "@delicate/contracts";
import { SHIPMENT_STATUS_LABELS } from "@delicate/contracts";
import { api } from "@/lib/api";
import { rands } from "@/lib/money";
import { useMe } from "@/components/use-me";
import { signOut } from "@/lib/session";
import {
  AppShell,
  IdentityFooter,
  WORKSPACES,
  type NavSection,
} from "@/components/shell/app-shell";
import type { PaletteGroup } from "@/components/shell/command-palette";

/**
 * Grouped the way the business runs: the day's work, the customers and the money, the things
 * set up once and changed rarely, and the engine underneath.
 *
 * The sidebar names fourteen places. A place with several screens shows them as tabs above
 * the page, so every screen the console had is still one click from where you would look for
 * it, without the sidebar listing thirty of them.
 */
const NAV: NavSection[] = [
  {
    group: "Workspace",
    items: [
      { href: "/admin", label: "Overview", icon: "space_dashboard", exact: true },
      {
        href: "/admin/dispatch",
        label: "Operations",
        icon: "dashboard",
        tabs: [
          { href: "/admin/dispatch", label: "Dispatch board" },
          { href: "/admin/plan", label: "Plan the day" },
          { href: "/admin/trips", label: "Trips" },
          { href: "/admin/capacity", label: "Capacity" },
          { href: "/admin/changes", label: "Change requests" },
        ],
      },
      { href: "/admin/live", label: "Live tracking", icon: "my_location" },
      { href: "/admin/shipments", label: "All shipments", icon: "local_shipping" },
      {
        href: "/admin/bookings",
        label: "Bookings",
        icon: "receipt_long",
        tabs: [
          { href: "/admin/bookings", label: "Bookings" },
          // Super admins only: see the filter below. Taking a booking spends a customer's
          // money, and it is here because the phone rings and the person answering it is us.
          { href: "/admin/book", label: "Book a delivery" },
        ],
      },
    ],
  },
  {
    group: "Business",
    items: [
      {
        href: "/admin/accounts",
        label: "Customers",
        icon: "apartment",
        tabs: [
          { href: "/admin/accounts", label: "Accounts" },
          { href: "/admin/membership", label: "Membership" },
          { href: "/admin/loyalty", label: "Rewards" },
        ],
      },
      {
        href: "/admin/finance",
        label: "Finance",
        icon: "account_balance",
        tabs: [
          { href: "/admin/finance", label: "Overview" },
          { href: "/admin/treasury", label: "Treasury" },
          { href: "/admin/payments", label: "Payments" },
          { href: "/admin/billing", label: "Billing" },
          { href: "/admin/top-ups", label: "Top-ups" },
          { href: "/admin/ledger", label: "Ledger" },
          { href: "/admin/reconciliation", label: "Reconciliation" },
        ],
      },
      {
        href: "/admin/reports",
        label: "Reports",
        icon: "monitoring",
        tabs: [
          { href: "/admin/reports", label: "Reports" },
          { href: "/admin/site-analytics", label: "Site analytics" },
        ],
      },
    ],
  },
  {
    group: "Management",
    items: [
      { href: "/admin/drivers", label: "Fleet and drivers", icon: "directions_car" },
      {
        href: "/admin/catalog",
        label: "Pricing and services",
        icon: "sell",
        tabs: [
          { href: "/admin/catalog", label: "Services and pricing" },
          // Super admins only: see the filter below. What a customer is charged is a
          // commercial commitment, so the rate cards sit behind the narrowest role there is.
          { href: "/admin/rates", label: "Rate cards" },
        ],
      },
      { href: "/admin/notifications", label: "Notifications", icon: "campaign" },
      { href: "/admin/settings", label: "Settings", icon: "settings" },
    ],
  },
  {
    group: "System",
    items: [
      {
        href: "/admin/system-events",
        label: "System monitoring",
        icon: "monitor_heart",
        tabs: [
          { href: "/admin/system-events", label: "System events" },
          { href: "/admin/outbox", label: "Outbox" },
        ],
      },
      { href: "/admin/audit", label: "Audit and activity", icon: "history" },
    ],
  },
];

/** Screens only a super admin may open. */
const SUPER_ADMIN_ONLY = ["/admin/book", "/admin/rates"];

/**
 * Ops console shell. Same wordmark, palette and type as the marketing site and the portal —
 * this is the back of the same shop, not a different building. Staff platform roles only;
 * customers are bounced to the portal.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const me = useMe();

  // The one number worth carrying in the navigation: a customer is waiting on each of these.
  const pending = useQuery({
    queryKey: ["admin", "changes", "pending-count"],
    queryFn: () => api<{ count: number }>("/v1/admin/changes/pending-count"),
    enabled: !!me.data?.user.platformRole && me.data.user.platformRole !== "driver",
    refetchInterval: 60_000,
  });

  // The search box's records: one request, answered by kind. Stable, so the box does not
  // refetch on every render of the shell.
  const searchRecords = useCallback(async (q: string): Promise<PaletteGroup[]> => {
    const r = await api<AdminSearchResult>(`/v1/admin/search?q=${encodeURIComponent(q)}`);
    return [
      {
        group: "Shipments",
        items: r.shipments.map((s) => ({
          href: `/admin/shipments/${s.id}`,
          label: `${s.waybill} · ${s.recipient ?? s.destination}`,
          meta: `${s.accountName} · ${SHIPMENT_STATUS_LABELS[s.status]}`,
          icon: "local_shipping",
        })),
      },
      {
        group: "Bookings",
        items: r.bookings.map((b) => ({
          href: `/admin/bookings/${b.id}`,
          label: b.customerReference ? `${b.reference} · ${b.customerReference}` : b.reference,
          meta: b.accountName,
          icon: "receipt_long",
        })),
      },
      {
        group: "Customers",
        items: r.accounts.map((a) => ({
          href: `/admin/accounts/${a.id}`,
          label: a.name,
          meta:
            a.organizationName && a.organizationName !== a.name
              ? `${a.code} · ${a.organizationName}`
              : a.code,
          icon: "apartment",
        })),
      },
      {
        group: "Drivers",
        items: r.drivers.map((d) => ({
          href: "/admin/drivers",
          label: d.name,
          meta: [d.vehicleRegistration, d.phone].filter(Boolean).join(" · "),
          icon: "directions_car",
        })),
      },
      {
        group: "Invoices",
        items: r.invoices.map((i) => ({
          href: `/admin/billing?invoice=${i.id}`,
          label: `${i.number} · ${rands(i.totalCents)}`,
          meta: `${i.accountName} · ${i.status}`,
          icon: "description",
        })),
      },
      {
        group: "Top-ups",
        items: r.topUps.map((t) => ({
          href: `/admin/accounts/${t.accountId}`,
          label: `${t.reference} · ${rands(t.amountCents)}`,
          meta: [t.accountName, t.status, t.providerRef].filter(Boolean).join(" · "),
          icon: "account_balance_wallet",
        })),
      },
      {
        group: "Payouts",
        items: r.payouts.map((p) => ({
          href: `/admin/payments?proposal=${p.id}`,
          label: `${p.reference} · ${rands(p.amountCents)}`,
          meta: [p.kind.replace(/_/g, " "), p.status, p.externalReference]
            .filter(Boolean)
            .join(" · "),
          icon: "payments",
        })),
      },
    ];
  }, []);

  useEffect(() => {
    if (me.error?.status === 401) router.replace("/login?next=/admin");
    if (me.data && !me.data.user.platformRole) router.replace("/portal");
    // A driver holds a platform role too, but nothing in here is theirs to open.
    if (me.data?.user.platformRole === "driver") router.replace("/driver");
  }, [me.error, me.data, router]);

  const user = me.data?.user;
  // Narrowed into a local so the role is non-null below; reading it off `me.data` again would
  // lose the check as far as the compiler is concerned.
  const platformRole = user?.platformRole;
  if (!user || !platformRole || platformRole === "driver") return null;

  return (
    <AppShell
      home="/admin"
      title="Ops console"
      subtitle={`Ops console · ${platformRole.replace(/_/g, " ")}`}
      nav={NAV.map((section) => ({
        ...section,
        items: section.items.map((item) => {
          const tabs = item.tabs
            ?.filter((t) => !SUPER_ADMIN_ONLY.includes(t.href) || platformRole === "super_admin")
            .map((t) => (t.href === "/admin/changes" ? { ...t, badge: pending.data?.count } : t));
          return {
            ...item,
            tabs,
            // The count rides on Operations too, so it is seen without opening the section.
            badge: item.href === "/admin/dispatch" ? pending.data?.count : item.badge,
          };
        }),
      }))}
      workspaces={WORKSPACES}
      searchRecords={searchRecords}
      footer={
        <IdentityFooter
          name={user.fullName ?? user.email}
          meta={platformRole.replace(/_/g, " ")}
          actions={[
            { label: "Settings", href: "/admin/settings" },
            { label: "Audit log", href: "/admin/audit" },
            {
              label: "Sign out",
              onClick: async () => {
                await signOut();
                router.replace("/");
              },
            },
          ]}
        />
      }
    >
      {children}
    </AppShell>
  );
}
