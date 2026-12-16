import { BOOKINGS_CLOSED_MESSAGE, type SiteStatus } from "@delicate/contracts";
import { fetchPublic } from "@/lib/server-api";

/**
 * The bar across the top of every page: that we are offline, when we are, and whatever the
 * operator is announcing from Admin -> Settings.
 *
 * Rendered by the root layout so the marketing site, the portal, the console and the driver
 * pages all say the same thing. Two lines rather than one when both apply: an announcement
 * about something else must not hide that bookings are closed. Not dismissible, because the
 * closed line is the answer to "why can't I book".
 *
 * If the engine cannot be reached the bar is simply absent -- the booking endpoints refuse on
 * their own, so a missing bar never means a booking gets through. Never printed: waybills and
 * quotes are printed from these pages.
 */
export async function SiteBanner() {
  const status = await fetchPublic<SiteStatus>("/v1/public/site-status");
  if (!status || (status.bookingsOpen && !status.message)) return null;
  return (
    <div
      role="status"
      className="space-y-1 bg-ink px-4 py-2.5 text-center text-sm text-white print:hidden"
    >
      {!status.bookingsOpen && <Line icon="info">{BOOKINGS_CLOSED_MESSAGE}</Line>}
      {status.message && <Line icon="campaign">{status.message}</Line>}
    </div>
  );
}

function Line({ icon, children }: { icon: string; children: string }) {
  return (
    <p className="break-words">
      <span
        className="material-symbols-outlined mr-1.5 align-[-4px] text-[18px] text-brand-yellow"
        aria-hidden="true"
      >
        {icon}
      </span>
      {children}
    </p>
  );
}
