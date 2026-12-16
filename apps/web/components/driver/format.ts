import { SHIPMENT_STATUS_LABELS, type ShipmentStatus } from "@delicate/contracts";

/** The shared label for a new job is "Assigned to a driver", an odd thing to tell the driver. */
export function statusLabel(status: ShipmentStatus | null): string {
  return !status || status === "assigned" || status === "booked"
    ? "To be collected"
    : SHIPMENT_STATUS_LABELS[status];
}

export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
}

/** "Fri, 18 Dec" from "2026-12-18". */
export function dayLabel(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString("en-ZA", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** A phone set to South African English puts a comma on its number pad, not a full stop. */
export function decimal(text: string): number | null {
  const clean = text.replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}
