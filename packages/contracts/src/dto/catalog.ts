import { z } from "zod";
import { applyBps, Bps, Cents, NonNegativeCents } from "../money.js";
import { Uuid } from "./common.js";

/**
 * Catalog & Pricing. Everything here is admin-editable; the quote engine is a pure function
 * over a RateCard + ServiceLevel + PackageType set (see `pricing.ts`).
 */

export const ServiceLevel = z.object({
  id: Uuid,
  code: z.string().min(2).max(32), // e.g. "standard", "on_demand"
  name: z.string().min(2).max(80),
  description: z.string().max(400).nullable(),
  /** Price multiplier on the distance component, in basis points (10000 = x1.0). */
  multiplierBps: z.number().int().min(1).max(100_000),
  /** Flat surcharge added on top, in cents. */
  surchargeCents: NonNegativeCents,
  /** Needs a delivery slot (Standard) or dispatches immediately (On-demand). */
  requiresSlot: z.boolean(),
  /** Latest booking time for same-day service, minutes after midnight local time. */
  sameDayCutoffMinutes: z.number().int().min(0).max(1439).nullable(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export type ServiceLevel = z.infer<typeof ServiceLevel>;

/** The operator's own way of sorting the packaging list. Managed in the console. */
export const PackageCategory = z.object({
  id: Uuid,
  name: z.string().trim().min(2).max(40),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export type PackageCategory = z.infer<typeof PackageCategory>;

export const UpsertPackageCategoryRequest = PackageCategory.omit({ id: true }).partial({
  sortOrder: true,
  active: true,
});
export type UpsertPackageCategoryRequest = z.infer<typeof UpsertPackageCategoryRequest>;

export const PackageType = z.object({
  id: Uuid,
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(80),
  description: z.string().max(400).nullable(),
  category: z.string().max(40),
  maxWeightKg: z.number().positive().nullable(),
  /**
   * The box, in whole centimetres.
   *
   * Nothing prices on it yet; it is what tells a dispatcher whether the day's work fits in
   * the car, and it is on the packaging list the business already keeps.
   */
  lengthCm: z.number().int().positive().max(500).nullable().default(null),
  widthCm: z.number().int().positive().max(500).nullable().default(null),
  heightCm: z.number().int().positive().max(500).nullable().default(null),
  /** Handling surcharge per parcel, in cents. */
  surchargeCents: NonNegativeCents,
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export type PackageType = z.infer<typeof PackageType>;

/**
 * Who a card was written for.
 *
 * `platform` cards are the house rates and one of them is the default. `group` and `account`
 * cards are negotiated: nothing reaches them except the group they belong to or the account
 * they are assigned to, so adding one can never change what anybody else pays.
 */
export const RateCardScope = z.enum(["platform", "group", "account"]);
export type RateCardScope = z.infer<typeof RateCardScope>;

/** The pricing levers. Money in cents, percentages in basis points. */
export const RateCard = z.object({
  id: Uuid,
  name: z.string().min(2).max(80),
  isDefault: z.boolean(),
  /** Live. An inactive card prices nothing -- it is a draft, or it has been replaced. */
  active: z.boolean(),
  scope: RateCardScope,
  /** The group whose rules these are, on a `group` card. */
  groupId: Uuid.nullable(),
  /** Who the card was negotiated with, on an `account` card. */
  accountId: Uuid.nullable(),
  /** Operating cost per kilometre (fuel + wear), the COGS input. */
  costPerKmCents: NonNegativeCents,
  /** Gross margin target: price = cogs / (1 - margin). */
  marginBps: Bps,
  fuelSurchargeBps: Bps,
  minFeeCents: NonNegativeCents,
  /** Charged for every drop after the first on a multi-drop booking. */
  /**
   * A flat handling charge for each delivery after the first, on top of its kilometres.
   *
   * A stop costs driver time whether it is down the road or across town -- finding the
   * place, parking, getting someone to the door -- and that is what this is. Set it to zero
   * for pricing on distance alone.
   */
  extraDropFeeCents: NonNegativeCents,
  /**
   * How much of its own distance a batched drop is charged, in basis points.
   *
   * Every delivery is priced on the road kilometres from the collection to its door, exactly
   * like the first one. But the second drop on a booking is not a second job: the van is
   * already loaded and already out, and the only new cost is the detour. So its kilometres
   * are charged at a fraction -- 6000 is 60% -- and the customer gets the saving that
   * batching actually produces. 10000 charges a batched drop like a separate trip; 0 makes
   * extra drops free of distance and leaves only the flat fee.
   */
  extraDropKmFactorBps: z.number().int().min(0).max(10_000),
  /** Options: liability cover as % of declared value (bps) with a minimum; the rest flat. */
  liabilityCoverBps: Bps,
  liabilityCoverMinCents: NonNegativeCents,
  /**
   * A share of what is being sent, charged on top of the delivery itself. 200 is 2%.
   *
   * Reads the same declared value liability cover does -- for an order placed through an
   * integrated store, that is the order's own total, sent with the booking exactly as the
   * ecommerce payload gave it to us. Charged whenever a value is present, whether or not the
   * customer also took liability cover: insuring the parcel and this are two different
   * things priced off the same number. Zero turns it off.
   */
  orderValueFeeBps: Bps,
  earlyCollectionFeeCents: NonNegativeCents,
  signatureFeeCents: NonNegativeCents,
  weddingVenueFeeCents: NonNegativeCents,
  /**
   * Date-conditional surcharges, charged on the distance component plus a flat amount, when
   * the delivery date qualifies. Zero everywhere until the business turns them on, which is
   * its own commercial decision and its own release — see `pricing.ts`.
   */
  weekendSurchargeBps: Bps,
  weekendSurchargeCents: NonNegativeCents,
  publicHolidaySurchargeBps: Bps,
  publicHolidaySurchargeCents: NonNegativeCents,
  /**
   * What a customer pays to be promised a narrow window rather than half a day. Charged on the
   * distance component plus a flat amount, like the dated surcharges, and zero until the
   * business prices it. Flat across widths: the policy sets how narrow a window may be, so
   * every one sold is worth about the same promise. Tiering by width can come later.
   */
  timedWindowSurchargeBps: Bps,
  timedWindowSurchargeCents: NonNegativeCents,
  /** Road-distance factor applied to straight-line km when no routing provider is available. */
  roadFactorBps: z.number().int().min(10_000).max(30_000),
  /**
   * Let this card price below the cost floor.
   *
   * The floor exists because an audit found a third of deliveries cash-negative, and one
   * shared floor over every card is what stops any single account being priced to a loss.
   * This is the hole in that, and it is here for one honest reason: an internal account used
   * to walk the whole booking flow end to end needs to produce a R0 booking, and a floor
   * derived from fuel and driver time will always lift R0 back to the cost of the trip.
   *
   * False on every card unless somebody deliberately sets it. A card with this on is not a
   * commercial rate and must never be assigned to a paying customer -- it would sell the job
   * for less than the diesel.
   */
  exemptFromCostFloor: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type RateCard = z.infer<typeof RateCard>;

export const UpsertRateCardRequest = RateCard.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  // Scope and ownership are set by the endpoint that creates the card, not by its body:
  // a group's card is created through the group, an account's through the account.
  scope: true,
  groupId: true,
  accountId: true,
}).partial({
  isDefault: true,
  active: true,
  // Optional so that leaving it out can only ever mean "no exemption", never grant one.
  exemptFromCostFloor: true,
  roadFactorBps: true,
  weekendSurchargeBps: true,
  weekendSurchargeCents: true,
  publicHolidaySurchargeBps: true,
  publicHolidaySurchargeCents: true,
});
export type UpsertRateCardRequest = z.infer<typeof UpsertRateCardRequest>;

export const UpsertServiceLevelRequest = ServiceLevel.omit({ id: true }).partial({
  active: true,
  sortOrder: true,
  description: true,
  sameDayCutoffMinutes: true,
});
export type UpsertServiceLevelRequest = z.infer<typeof UpsertServiceLevelRequest>;

export const UpsertPackageTypeRequest = PackageType.omit({ id: true }).partial({
  active: true,
  sortOrder: true,
  description: true,
  maxWeightKg: true,
  lengthCm: true,
  widthCm: true,
  heightCm: true,
});
export type UpsertPackageTypeRequest = z.infer<typeof UpsertPackageTypeRequest>;

/**
 * How much one delivery may carry.
 *
 * A drop is one address and one driver arriving at it, so what fits is a question about a
 * vehicle, not about the software. The operator owns the answer -- it changes with the fleet
 * -- so it lives in settings rather than in a constant somebody has to deploy.
 */
export const BookingLimits = z.object({
  /** Parcels at one address, counting quantities. */
  maxParcelsPerDrop: z.number().int().min(1).max(200),
  /** Different kinds of parcel at one address, i.e. lines on the form. */
  maxParcelLinesPerDrop: z.number().int().min(1).max(20),
  /** Everything at one address, added up. Null when the only limit is per package type. */
  maxWeightKgPerDrop: z.number().positive().max(5_000).nullable(),
});
export type BookingLimits = z.infer<typeof BookingLimits>;

/**
 * Whether we are taking new bookings at all.
 *
 * A switch the operator throws, not a capacity rule: when it is off every new booking is
 * refused -- portal, console and service API alike. Bookings already made are untouched and
 * carry on through dispatch.
 *
 * It carries no wording. It used to, and the same box then had to serve two states: somebody
 * going back online typed "Online" into it, which is what customers would have been told the
 * next time bookings closed. Anything the operator wants to say goes in `SiteMessage`.
 */
export const BookingIntake = z.object({ open: z.boolean() });
export type BookingIntake = z.infer<typeof BookingIntake>;

/** The one sentence for "we are offline": the site bar, the booking form and the API refusal. */
export const BOOKINGS_CLOSED_MESSAGE = "We are not accepting new bookings at the moment.";

/**
 * An announcement on every page, in the operator's words, whether or not we are taking bookings.
 * The text outlives being taken down, so the same notice can go back up without retyping it.
 */
export const SiteMessage = z
  .object({ visible: z.boolean(), message: z.string().trim().max(300) })
  .refine((m) => !m.visible || m.message.length > 0, {
    path: ["message"],
    message: "write a message before showing it",
  });
export type SiteMessage = z.infer<typeof SiteMessage>;

/** What the bar at the top of every page needs, and nothing a stranger should not see. */
export const SiteStatus = z.object({
  bookingsOpen: z.boolean(),
  /** Null when there is nothing up. An unpublished draft is never sent. */
  message: z.string().nullable(),
});
export type SiteStatus = z.infer<typeof SiteStatus>;

export const CatalogResponse = z.object({
  serviceLevels: z.array(ServiceLevel),
  packageTypes: z.array(PackageType),
  vatBps: Bps,
  currency: z.literal("ZAR"),
  /** Published with the catalog because the booking form has to enforce them as you type. */
  bookingLimits: BookingLimits,
  /** So the booking form can say we are closed before anyone fills it in. */
  bookingIntake: BookingIntake,
  /** So the booking form can group a long packaging list into something readable. */
  packageCategories: z.array(PackageCategory),
});
export type CatalogResponse = z.infer<typeof CatalogResponse>;

/** A settings row: typed on read, stored as JSON. */
export const SettingKey = z.enum([
  "company.depot_address",
  "company.vat_registered",
  "company.vat_bps",
  "company.timezone",
  "booking.same_day_cutoff_minutes",
  "booking.limits",
  "booking.intake",
  "site.message",
  "pricing.cost_model",
  "scheduling.policy",
  "settlement.rules",
  "treasury.policy",
  "company.tax_profile",
  "company.waybill_terms",
  "notifications.admin_copy",
  "loyalty.program",
]);

/**
 * What happens to the money when a delivery does not arrive.
 *
 * Not one flag, because "failed" covers two different things. We drove there either way, so a
 * recipient who was out, gave the wrong address or sent the food back has had the work done
 * and is charged for it. A parcel we damaged is our mistake and is refunded. `other` is not
 * guessable, so it is held for a person to decide rather than silently charged or refunded.
 */
export const FailureCharge = z.enum(["charge", "refund", "review"]);
export type FailureCharge = z.infer<typeof FailureCharge>;

export const FailurePolicy = z.object({
  recipient_unavailable: FailureCharge.default("charge"),
  wrong_address: FailureCharge.default("charge"),
  refused: FailureCharge.default("charge"),
  damaged: FailureCharge.default("refund"),
  other: FailureCharge.default("review"),
});
export type FailurePolicy = z.infer<typeof FailurePolicy>;

/**
 * How money splits per shipment. Admin-editable; snapshotted into every settlement.
 *
 * Fuel is deliberately absent: it is derived from `pricing.cost_model` (litres per 100 km times
 * the pump price), so there is one answer to what a kilometre costs rather than a pricing
 * number and a settlement number that drift apart. Vehicle wear is a cost but not a fuel-card
 * payable, so it is not part of this.
 */
export const SettlementRules = z.object({
  /**
   * The driver's share of each delivery, in basis points (3000 is 30%), taken from what the
   * delivery was charged excluding VAT after its fuel has been paid for. Drivers are not paid
   * per drop, per kilometre or per hour; this is the whole of their pay.
   *
   * Defaults to zero, so a database saved under the old per-drop rule reads cleanly and pays
   * nothing until the percentage is set, rather than guessing one.
   */
  driverShareBps: Bps.default(0),
  failurePolicy: FailurePolicy.default({
    recipient_unavailable: "charge",
    wrong_address: "charge",
    refused: "charge",
    damaged: "refund",
    other: "review",
  }),
});
export type SettlementRules = z.infer<typeof SettlementRules>;

/**
 * What a driver earns for one delivery: their percentage of the charge excluding VAT, after
 * the delivery's fuel. VAT is SARS's money and fuel is paid for before anyone shares in what is
 * left, so neither is part of the base. A delivery whose fuel cost more than it was charged
 * earns nothing rather than a negative amount.
 */
export function driverEarningCents(
  rules: Pick<SettlementRules, "driverShareBps">,
  chargeExVatCents: Cents,
  fuelCostCents: Cents,
): Cents {
  return applyBps(Math.max(0, chargeExVatCents - fuelCostCents), rules.driverShareBps);
}
export type SettingKey = z.infer<typeof SettingKey>;
