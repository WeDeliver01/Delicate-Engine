import { z } from "zod";
import { defineEvent } from "./envelope.js";
import { Cents } from "../money.js";
import { AccountRole, AccountType, BillingMode } from "../enums.js";
import { ShipmentStatus } from "../dto/bookings.js";
import { ChangeRequestKind } from "../dto/change-requests.js";
import { SequenceSource, TripStopKind } from "../dto/operations.js";
import { LatLng } from "../dto/geo.js";

/**
 * The event catalog. Every event the engine emits is declared here so producers (API) and
 * consumers (worker, other services) share one definition. Later phases append entries;
 * existing entries are versioned, never edited in place.
 */

export const AccountCreated = defineEvent(
  "account.created",
  z.object({
    accountId: z.string().uuid(),
    organizationId: z.string().uuid().nullable(),
    type: AccountType,
    billingMode: BillingMode,
    name: z.string(),
  }),
);

export const MembershipGranted = defineEvent(
  "membership.granted",
  z.object({
    accountId: z.string().uuid(),
    userId: z.string().uuid(),
    role: AccountRole,
  }),
);

export const MembershipRevoked = defineEvent(
  "membership.revoked",
  z.object({ accountId: z.string().uuid(), userId: z.string().uuid() }),
);

export const TopUpRequested = defineEvent(
  "wallet.topup_requested",
  z.object({
    accountId: z.string().uuid(),
    topUpId: z.string().uuid(),
    provider: z.string(),
    amountCents: Cents,
  }),
);

export const TopUpConfirmed = defineEvent(
  "wallet.topup_confirmed",
  z.object({
    accountId: z.string().uuid(),
    topUpId: z.string().uuid(),
    provider: z.string(),
    amountCents: Cents,
    balanceAfterCents: Cents,
  }),
);

export const WalletAdjusted = defineEvent(
  "wallet.adjusted",
  z.object({
    accountId: z.string().uuid(),
    entryId: z.string().uuid(),
    amountCents: Cents,
    reason: z.string(),
  }),
);

export const CreditTermsChanged = defineEvent(
  "account.credit_terms_changed",
  z.object({
    accountId: z.string().uuid(),
    billingMode: BillingMode,
    creditLimitCents: Cents,
  }),
);

export const BookingConfirmed = defineEvent(
  "booking.confirmed",
  z.object({
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    reference: z.string(),
    serviceLevelCode: z.string(),
    slotDate: z.string().nullable(),
    slotWindowKey: z.string().nullable(),
    totalCents: Cents,
    /*
      Null when the booking costs nothing, because a hold for R0 is not a thing the wallet
      will take and not a thing worth taking.

      Widening an existing payload rather than adding a version, which the house rule says
      not to do. The narrow reason: no handler reads this field -- holdId is looked up from
      the booking row everywhere it matters -- so nothing can break on it, and the
      alternative is a zero-priced booking that cannot emit its own event and therefore
      cannot be made at all. `slotDate` and `slotWindowKey` beside it are already nullable
      for the same kind of reason.
    */
    holdId: z.string().uuid().nullable(),
    shipments: z.array(z.object({ shipmentId: z.string().uuid(), waybill: z.string() })),
  }),
);

export const BookingRejected = defineEvent(
  "booking.rejected",
  z.object({
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    quoteId: z.string().uuid(),
    reason: z.string(),
    totalCents: Cents,
  }),
);

export const BookingCancelled = defineEvent(
  "booking.cancelled",
  z.object({
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    reference: z.string(),
    reason: z.string(),
    holdReleased: z.boolean(),
  }),
);

export const ShipmentStatusChanged = defineEvent(
  "shipment.status_changed",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    from: ShipmentStatus,
    to: ShipmentStatus,
    note: z.string().nullable(),
  }),
);

export const ShipmentAssigned = defineEvent(
  "shipment.assigned",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    driverId: z.string().uuid(),
    previousDriverId: z.string().uuid().nullable(),
    source: z.enum(["auto", "dispatcher"]),
    plannedKm: z.number().nonnegative(),
  }),
);

export const ShipmentUnassigned = defineEvent(
  "shipment.unassigned",
  z.object({
    shipmentId: z.string().uuid(),
    waybill: z.string(),
    driverId: z.string().uuid(),
    reason: z.string(),
  }),
);

/**
 * A driver clocked on, and off.
 *
 * Separate from `shift.started`/`shift.ended` below, which are about the odometer pair and
 * carry a reading. Clocking on takes one button and no mileage, so it cannot borrow a payload
 * built around a number the driver may never type.
 *
 * `reopened` tells a second start in a day from the first: a driver who closes off after the
 * morning run and comes back for an afternoon one is one shift with a gap in it, not two.
 */
export const ShiftOpened = defineEvent(
  "shift.opened",
  z.object({
    shiftId: z.string().uuid(),
    driverId: z.string().uuid(),
    date: z.string(),
    reopened: z.boolean(),
  }),
);

export const ShiftClosed = defineEvent(
  "shift.closed",
  z.object({
    shiftId: z.string().uuid(),
    driverId: z.string().uuid(),
    date: z.string(),
  }),
);

export const ShiftStarted = defineEvent(
  "shift.started",
  z.object({
    shiftId: z.string().uuid(),
    driverId: z.string().uuid(),
    date: z.string(),
    odometerKm: z.number(),
  }),
);

export const ShiftEnded = defineEvent(
  "shift.ended",
  z.object({
    shiftId: z.string().uuid(),
    driverId: z.string().uuid(),
    date: z.string(),
    odometerKm: z.number(),
    distanceKm: z.number(),
  }),
);

export const CollectionCompleted = defineEvent(
  "collection.completed",
  z.object({
    bookingId: z.string().uuid(),
    driverId: z.string().uuid(),
    shipmentIds: z.array(z.string().uuid()),
  }),
);

/** The only settlement trigger. Carries the ACTUAL distance the optimizer/app measured. */
export const DeliveryCompleted = defineEvent(
  "delivery.completed",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    driverId: z.string().uuid(),
    actualKm: z.number().nonnegative(),
    plannedKm: z.number().nonnegative(),
    receivedBy: z.string(),
  }),
);

export const DeliveryFailed = defineEvent(
  "delivery.failed",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    waybill: z.string(),
    driverId: z.string().uuid(),
    reason: z.string(),
  }),
);

export const FuelLogged = defineEvent(
  "fuel.logged",
  z.object({
    fuelLogId: z.string().uuid(),
    driverId: z.string().uuid(),
    litres: z.number(),
    amountCents: Cents,
  }),
);

export const SettlementPosted = defineEvent(
  "settlement.posted",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    driverId: z.string().uuid().nullable(),
    journalId: z.string().uuid(),
    revenueCents: Cents,
    vatCents: Cents,
    fuelCostCents: Cents,
    driverEarningCents: Cents,
    marginCents: Cents,
    actualKm: z.number(),
  }),
);

/**
 * A pre-settled shipment corrected once it really happened: the driver is now known and the
 * kilometres are the ones that were driven. A separate event from `settlement.posted` so a
 * handler that acts on money arriving does not act twice on the same delivery.
 */
export const SettlementTruedUp = defineEvent(
  "settlement.trued_up",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    driverId: z.string().uuid().nullable(),
    journalId: z.string().uuid(),
    revenueCents: Cents,
    vatCents: Cents,
    fuelCostCents: Cents,
    driverEarningCents: Cents,
    marginCents: Cents,
    actualKm: z.number(),
  }),
);

/** A booking-time settlement undone because the booking was cancelled before it was driven. */
export const SettlementReversed = defineEvent(
  "settlement.reversed",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    journalId: z.string().uuid(),
    revenueCents: Cents,
    vatCents: Cents,
    marginCents: Cents,
  }),
);

export const BookingCharged = defineEvent(
  "booking.charged",
  z.object({
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    reference: z.string(),
    amountCents: Cents,
    walletEntryId: z.string().uuid(),
  }),
);

/** A settlement's margin changed after it was earmarked, and the earmarks were moved to match. */
export const TreasuryCorrected = defineEvent(
  "treasury.corrected",
  z.object({
    settlementRef: z.string(),
    shipmentId: z.string().uuid().nullable(),
    period: z.string(),
    previousMarginCents: Cents,
    marginCents: Cents,
    lines: z.array(
      z.object({ walletId: z.string().uuid(), walletSlug: z.string(), amountCents: Cents }),
    ),
  }),
);

/**
 * A monthly invoice was paid in full. Carries the bookings it covered, because on a postpaid
 * account this, and not `booking.charged`, is when the customer's money arrives for them.
 */
export const InvoicePaid = defineEvent(
  "invoice.paid",
  z.object({
    invoiceId: z.string().uuid(),
    accountId: z.string().uuid(),
    number: z.string(),
    totalCents: Cents,
    bookingIds: z.array(z.string().uuid()),
  }),
);

/** Treasury earmarked a settlement's contribution margin across the allocation wallets. */
export const TreasuryAllocated = defineEvent(
  "treasury.allocated",
  z.object({
    settlementRef: z.string(),
    shipmentId: z.string().uuid().nullable(),
    period: z.string(),
    marginCents: Cents,
    lines: z.array(
      z.object({ walletId: z.string().uuid(), walletSlug: z.string(), amountCents: Cents }),
    ),
  }),
);

/** A money movement the engine wants a human to make. Nothing is paid until it is executed. */
export const PaymentProposed = defineEvent(
  "payment.proposed",
  z.object({
    proposalId: z.string().uuid(),
    reference: z.string(),
    kind: z.enum(["driver_earnings_payout", "driver_fuel_load", "vendor_payment"]),
    amountCents: Cents,
    driverId: z.string().uuid().nullable(),
    vendorName: z.string().nullable(),
    period: z.string(),
  }),
);

export const PaymentApproved = defineEvent(
  "payment.approved",
  z.object({
    proposalId: z.string().uuid(),
    reference: z.string(),
    amountCents: Cents,
    approvedByUserId: z.string().uuid().nullable(),
  }),
);

/** The money has actually left. Recorded by the human who moved it, with their proof. */
export const PaymentExecuted = defineEvent(
  "payment.executed",
  z.object({
    proposalId: z.string().uuid(),
    reference: z.string(),
    kind: z.enum(["driver_earnings_payout", "driver_fuel_load", "vendor_payment"]),
    amountCents: Cents,
    driverId: z.string().uuid().nullable(),
    externalReference: z.string(),
    journalId: z.string().uuid(),
  }),
);

/**
 * A customer asked for something about a booked shipment to change. Emitted whether or not the
 * engine could apply it itself, because both outcomes are things the customer is told about
 * and both are things ops may want to see.
 */
export const ShipmentChangeRequested = defineEvent(
  "shipment.change_requested",
  z.object({
    changeRequestId: z.string().uuid(),
    shipmentId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    kind: ChangeRequestKind,
    autoApplied: z.boolean(),
    heldBecause: z.string().nullable(),
  }),
);

/** Ops ruled on a held change. */
export const ShipmentChangeDecided = defineEvent(
  "shipment.change_decided",
  z.object({
    changeRequestId: z.string().uuid(),
    shipmentId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    kind: ChangeRequestKind,
    approved: z.boolean(),
    note: z.string().nullable(),
  }),
);

/**
 * Operations (Phase 7). A trip is the unit of dispatch: one driver, one date, one ordered list
 * of stops. None of these events moves money — settlement stays triggered by `delivery.completed`
 * with actual km, and invariant 7 is unchanged.
 */

export const TripPlanned = defineEvent(
  "trip.planned",
  z.object({
    tripId: z.string().uuid(),
    reference: z.string(),
    driverId: z.string().uuid(),
    date: z.string(),
    stopCount: z.number().int().nonnegative(),
    plannedKm: z.number().nonnegative(),
    sequenceSource: SequenceSource,
  }),
);

/** Handed to the driver: until this, the trip is a dispatcher's draft and the app cannot see it. */
export const TripReleased = defineEvent(
  "trip.released",
  z.object({
    tripId: z.string().uuid(),
    reference: z.string(),
    driverId: z.string().uuid(),
    date: z.string(),
    stopCount: z.number().int().nonnegative(),
  }),
);

export const TripStarted = defineEvent(
  "trip.started",
  z.object({
    tripId: z.string().uuid(),
    reference: z.string(),
    driverId: z.string().uuid(),
    shiftId: z.string().uuid().nullable(),
    date: z.string(),
  }),
);

export const TripCompleted = defineEvent(
  "trip.completed",
  z.object({
    tripId: z.string().uuid(),
    reference: z.string(),
    driverId: z.string().uuid(),
    date: z.string(),
    stopsDone: z.number().int().nonnegative(),
    stopsSkipped: z.number().int().nonnegative(),
    plannedKm: z.number().nonnegative(),
  }),
);

/**
 * The driver is at a stop. One event with a `kind` rather than separate arrival events for a
 * collection and a drop: two code paths whose only difference is a field they both already carry
 * is two paths to keep in step for no gain.
 */
export const TripStopArrived = defineEvent(
  "trip.stop_arrived",
  z.object({
    tripId: z.string().uuid(),
    stopId: z.string().uuid(),
    kind: TripStopKind,
    sequence: z.number().int().positive(),
    bookingId: z.string().uuid(),
    shipmentId: z.string().uuid().nullable(),
    driverId: z.string().uuid(),
    /** Minutes late against the planned arrival; negative is early. Null when unplanned. */
    varianceMinutes: z.number().int().nullable(),
    location: LatLng.nullable(),
  }),
);

/** The order changed after the trip was released. Audited, because a driver may be mid-route. */
export const TripStopResequenced = defineEvent(
  "trip.stop_resequenced",
  z.object({
    tripId: z.string().uuid(),
    driverId: z.string().uuid(),
    sequenceSource: SequenceSource,
    /** Stop ids, in the order they were and the order they now are. */
    from: z.array(z.string().uuid()),
    to: z.array(z.string().uuid()),
  }),
);

/**
 * A shipment that is going to miss what was promised, said before the customer phones.
 *
 * Emitted once per shipment per window by a sweep, not per tick: a dispatcher who gets the same
 * alert every thirty seconds stops reading alerts.
 */
export const ShipmentAtRisk = defineEvent(
  "shipment.at_risk",
  z.object({
    shipmentId: z.string().uuid(),
    bookingId: z.string().uuid(),
    accountId: z.string().uuid(),
    waybill: z.string(),
    tripId: z.string().uuid().nullable(),
    driverId: z.string().uuid().nullable(),
    reason: z.enum(["window_passed", "eta_after_window", "unassigned_near_cutoff"]),
    /** Minutes past the promise, or until it, depending on the reason. */
    minutes: z.number().int(),
    windowEndMinute: z.number().int().nullable(),
  }),
);

export const DomainEvent = z.discriminatedUnion("type", [
  AccountCreated,
  MembershipGranted,
  MembershipRevoked,
  TopUpRequested,
  TopUpConfirmed,
  WalletAdjusted,
  CreditTermsChanged,
  BookingConfirmed,
  BookingRejected,
  BookingCancelled,
  ShipmentStatusChanged,
  ShipmentAssigned,
  ShipmentUnassigned,
  ShiftOpened,
  ShiftClosed,
  ShiftStarted,
  ShiftEnded,
  CollectionCompleted,
  DeliveryCompleted,
  DeliveryFailed,
  FuelLogged,
  SettlementPosted,
  SettlementTruedUp,
  SettlementReversed,
  BookingCharged,
  InvoicePaid,
  TreasuryAllocated,
  TreasuryCorrected,
  PaymentProposed,
  PaymentApproved,
  PaymentExecuted,
  ShipmentChangeRequested,
  ShipmentChangeDecided,
  TripPlanned,
  TripReleased,
  TripStarted,
  TripCompleted,
  TripStopArrived,
  TripStopResequenced,
  ShipmentAtRisk,
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
export type DomainEventType = DomainEvent["type"];
export type DomainEventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;

export const DOMAIN_EVENT_TYPES: readonly DomainEventType[] = DomainEvent.options.map(
  (o) => o.shape.type.value,
);
