import type { BookingIntake } from "@delicate/contracts";
import { fetchPublic } from "@/lib/server-api";

/**
 * The one line every page carries while we are not taking bookings.
 *
 * Rendered by the root layout so the marketing site, the portal and the console all say the
 * same thing, in the operator's words from Admin -> Settings. Not dismissible: it is the
 * answer to "why can't I book", and hiding it is how someone fills in a form for nothing.
 *
 * If the engine cannot be reached the banner is simply absent -- the booking endpoints still
 * refuse on their own, so a missing banner never means a booking gets through.
 */
export async function BookingIntakeBanner() {
  const intake = await fetchPublic<BookingIntake>("/v1/public/booking-intake");
  if (!intake || intake.open) return null;
  return (
    <div role="status" className="bg-ink px-4 py-2.5 text-center text-sm text-white">
      <span
        className="material-symbols-outlined mr-1.5 align-[-4px] text-[18px] text-brand-yellow"
        aria-hidden="true"
      >
        info
      </span>
      {intake.message}
    </div>
  );
}
