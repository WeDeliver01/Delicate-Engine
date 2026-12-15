import { z } from "zod";
import { Uuid } from "./common.js";
import { ShipmentStatus, BookingStatus } from "./bookings.js";

/**
 * The console's search box: one query, answered from every place a record could be.
 *
 * Grouped by kind rather than ranked into one list, because the person typing already knows
 * what they are looking for. "HBB" is an account code; "BK-2612" is a booking; a phone number
 * is a recipient. Each group is short, and each row is enough to tell two matches apart.
 */
export const AdminSearchQuery = z.object({
  q: z.string().trim().min(2).max(120),
});
export type AdminSearchQuery = z.infer<typeof AdminSearchQuery>;

export const AdminSearchResult = z.object({
  q: z.string(),
  shipments: z.array(
    z.object({
      id: Uuid,
      waybill: z.string(),
      status: ShipmentStatus,
      accountName: z.string(),
      recipient: z.string().nullable(),
      destination: z.string(),
    }),
  ),
  bookings: z.array(
    z.object({
      id: Uuid,
      reference: z.string(),
      customerReference: z.string().nullable(),
      status: BookingStatus,
      accountName: z.string(),
      slotDate: z.string().nullable(),
    }),
  ),
  accounts: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      code: z.string(),
      organizationName: z.string().nullable(),
    }),
  ),
  /** Empty for roles that may not see the roster. */
  drivers: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      phone: z.string().nullable(),
      vehicleRegistration: z.string().nullable(),
    }),
  ),
});
export type AdminSearchResult = z.infer<typeof AdminSearchResult>;
