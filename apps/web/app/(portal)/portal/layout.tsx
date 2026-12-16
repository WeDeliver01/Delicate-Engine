"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMe } from "@/components/use-me";
import { ActingAsBanner } from "@/components/shell/acting-as-banner";
import { signOut } from "@/lib/session";
import Link from "next/link";
import {
  AppShell,
  IdentityFooter,
  WORKSPACES,
  type NavSection,
} from "@/components/shell/app-shell";

/**
 * Grouped by what the customer came to do, not by which module owns the page. "Book" is first
 * and alone because it is why most people open this at all.
 */
const NAV: NavSection[] = [
  {
    group: "Deliveries",
    items: [
      { href: "/portal", label: "Dashboard", icon: "space_dashboard", exact: true },
      { href: "/portal/book", label: "Book a delivery", icon: "add_box" },
      /*
        One entry, not two. A booking and a shipment are different objects to the engine --
        one order, N parcels -- but a customer who sent one cake sent one thing, and two menu
        items listing the same row is a distinction we are asking them to care about for our
        benefit. The order is still there, reached from the delivery that belongs to it.
      */
      { href: "/portal/shipments", label: "All deliveries", icon: "local_shipping" },
      { href: "/portal/addresses", label: "Addresses", icon: "book_2" },
    ],
  },
  {
    group: "Money",
    items: [
      { href: "/portal/money", label: "Overview", icon: "payments" },
      { href: "/portal/wallet", label: "Wallet", icon: "account_balance_wallet" },
      { href: "/portal/invoices", label: "Invoices", icon: "description" },
      { href: "/portal/quotes", label: "Quotes", icon: "request_quote" },
      { href: "/portal/rewards", label: "Rewards", icon: "loyalty" },
      { href: "/portal/membership", label: "Membership", icon: "card_membership" },
    ],
  },
  {
    group: "Account",
    items: [
      { href: "/portal/members", label: "Team", icon: "group" },
      { href: "/portal/notifications", label: "Alerts", icon: "notifications" },
      { href: "/portal/integration", label: "Integration", icon: "integration_instructions" },
    ],
  },
];

const ONBOARDING = "/portal/accounts/new";

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useMe();

  useEffect(() => {
    if (me.error?.status === 401) router.replace("/login?next=/portal");
  }, [me.error, router]);

  /*
    Somebody who has just signed up — by email or through Google — has a profile and no
    account, because an account is ours to create and theirs to name. Every page in here
    needs one, so there is exactly one place for them to be, and the dashboard is not it.
    Staff reaching into a customer are exempt: they are working inside an account that exists,
    it is simply not one of their own.
  */
  const needsOnboarding = Boolean(me.data) && me.data!.accounts.length === 0 && !me.data!.actingAs;
  // A driver has no customer account and never will: asking one to name a business is the wrong
  // page. One who also sends parcels of their own has an account, and stays here like anybody.
  const isDriver = me.data?.user.platformRole === "driver";
  useEffect(() => {
    if (!needsOnboarding) return;
    if (isDriver) router.replace("/driver");
    else if (pathname !== ONBOARDING) router.replace(ONBOARDING);
  }, [needsOnboarding, isDriver, pathname, router]);

  if (me.isLoading) return <Centered>Loading your account…</Centered>;
  if (me.error) return <Centered>Could not load your profile: {me.error.message}</Centered>;
  if (!me.data) return null;
  // Hold the frame back for the one render between deciding to redirect and arriving, rather
  // than flashing an empty dashboard on the way past.
  if (needsOnboarding && isDriver) return <Centered>Opening your deliveries…</Centered>;
  if (needsOnboarding && pathname !== ONBOARDING) return <Centered>Setting you up…</Centered>;

  const { user, accounts } = me.data;
  // Whoever's account this is -- one of theirs, or the customer staff stepped into.
  const active = me.activeAccount;

  return (
    <AppShell
      home="/portal"
      title="Delicate Courier"
      subtitle={active ? active.name : "Customer portal"}
      nav={NAV}
      workspaces={user.platformRole && !isDriver ? WORKSPACES : undefined}
      aside={
        isDriver ? (
          <a href="/driver" className="link-quiet block text-xs">
            My deliveries →
          </a>
        ) : null
      }
      topAction={
        // The dashboard and the booking page already lead with this action.
        pathname === "/portal" || pathname.startsWith("/portal/book") ? null : (
          <Link href="/portal/book" className="btn btn-primary btn-sm">
            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
              add
            </span>
            <span className="hidden sm:inline">Book a delivery</span>
            <span className="sm:hidden">Book</span>
          </Link>
        )
      }
      footer={
        <IdentityFooter
          name={user.fullName ?? user.email}
          meta={active ? active.name : "No account yet"}
          accounts={accounts}
          activeAccountId={active?.id ?? null}
          onSwitch={(id) => me.switchAccount(id)}
          newAccountHref="/portal/accounts/new"
          actions={[
            { label: "Notification settings", href: "/portal/notifications" },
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
      {me.data.actingAs && <ActingAsBanner account={me.data.actingAs} />}
      {children}
    </AppShell>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-subtle">
      {children}
    </div>
  );
}
