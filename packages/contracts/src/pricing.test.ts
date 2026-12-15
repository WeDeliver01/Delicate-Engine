import { describe, expect, it } from "vitest";
import {
  costFloorCents,
  NO_MEMBERSHIP,
  type CostModel,
  dateFlagsFor,
  directCostCents,
  haversineKm,
  priceQuote,
  type PricingInput,
  toCustomerBreakdown,
  variableCostCentsPerKm,
} from "./pricing.js";
import { driverEarningCents, SettlementRules } from "./dto/catalog.js";
import type { PackageType, RateCard, ServiceLevel } from "./dto/catalog.js";

const card: RateCard = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Default",
  isDefault: true,
  active: true,
  costPerKmCents: 170,
  marginBps: 5_500,
  fuelSurchargeBps: 450,
  minFeeCents: 15_000,
  extraDropFeeCents: 4_500,
  extraDropKmFactorBps: 6_000,
  liabilityCoverBps: 250,
  liabilityCoverMinCents: 2_500,
  orderValueFeeBps: 200,
  earlyCollectionFeeCents: 6_000,
  signatureFeeCents: 1_500,
  weddingVenueFeeCents: 12_000,
  weekendSurchargeBps: 0,
  weekendSurchargeCents: 0,
  publicHolidaySurchargeBps: 0,
  publicHolidaySurchargeCents: 0,
  roadFactorBps: 13_000,
  exemptFromCostFloor: false,
  createdAt: "2026-09-20T00:00:00.000Z",
  updatedAt: "2026-09-20T00:00:00.000Z",
};

const standard: ServiceLevel = {
  id: "00000000-0000-4000-8000-000000000010",
  code: "standard",
  name: "Standard",
  description: null,
  multiplierBps: 10_000,
  surchargeCents: 0,
  requiresSlot: true,
  sameDayCutoffMinutes: 600,
  sortOrder: 1,
  active: true,
};

const onDemand: ServiceLevel = {
  ...standard,
  id: "00000000-0000-4000-8000-000000000011",
  code: "on_demand",
  name: "On-demand",
  multiplierBps: 15_000,
  surchargeCents: 5_000,
  requiresSlot: false,
};

const cake: PackageType = {
  id: "00000000-0000-4000-8000-000000000020",
  code: "cake",
  name: "Cake",
  description: null,
  category: "cake",
  maxWeightKg: 20,
  surchargeCents: 2_000,
  sortOrder: 1,
  active: true,
};

// Inert on purpose: every pre-existing test in this file asserts exact cents against the
// rate card alone, and the cost floor must not move a single one of them. Its own behaviour
// -- including the real October 2026 figures from the pricing audit -- is tested separately,
// below, against scenarios built to make it bind.
const inertCostModel: CostModel = {
  fuelPriceCentsPerLitre: 1,
  fuelConsumptionL100km: 1,
  vehicleWearCentsPerKm: 0,
  driverCostCentsPerHour: 0,
  effectiveSpeedKmh: 100,
  collectionMinutes: 0,
  dropMinutes: 0,
  targetMarginBps: 0,
};

const base: PricingInput = {
  legsKm: [8.2, 12.5, 9.3],
  dropCount: 1,
  rateCard: card,
  serviceLevel: standard,
  costModel: inertCostModel,
  membership: NO_MEMBERSHIP,
  parcels: [],
  options: {
    liabilityCover: false,
    declaredValueCents: 0,
    earlyCollection: false,
    signatureOnDelivery: false,
    weddingVenue: false,
  },
  vatBps: 1_500,
};

/**
 * Every delivery is priced on the road kilometres from the collection to its own door. The
 * second one on a booking is not a second job -- the van is loaded and already out -- so its
 * kilometres are charged at a fraction. These pin down that the discount is real, that it is
 * the operator's number and not a constant in here, and that a single drop is unaffected.
 */
describe("pricing a batch of drops", () => {
  const billable = { overheadKm: 10, dropKm: [20, 20] };

  it("charges a batched drop a share of its own distance", () => {
    const q = priceQuote({ ...base, dropCount: 2, legsKm: [5, 20, 18, 5], billable });
    // 10 overhead + 20 full + 20 x 60% = 42 km
    expect(q.cogsCents).toBe(roundTo(42 * 170));
    // What was driven is still recorded; the gap between the two is the discount.
    expect(q.distanceKm).toBe(48);
  });

  it("is the operator's fraction, not ours", () => {
    const dearer = priceQuote({
      ...base,
      dropCount: 2,
      legsKm: [5, 20, 18, 5],
      billable,
      rateCard: { ...card, extraDropKmFactorBps: 10_000 },
    });
    // Charged like a separate trip: 10 + 20 + 20.
    expect(dearer.cogsCents).toBe(roundTo(50 * 170));

    const free = priceQuote({
      ...base,
      dropCount: 2,
      legsKm: [5, 20, 18, 5],
      billable,
      rateCard: { ...card, extraDropKmFactorBps: 0 },
    });
    expect(free.cogsCents).toBe(roundTo(30 * 170));
  });

  it("charges a far second drop more than a near one", () => {
    // The whole point. A flat fee charged the same for both.
    const near = priceQuote({
      ...base,
      dropCount: 2,
      legsKm: [5, 20, 2, 5],
      billable: { overheadKm: 10, dropKm: [20, 2] },
    });
    const far = priceQuote({
      ...base,
      dropCount: 2,
      legsKm: [5, 20, 40, 5],
      billable: { overheadKm: 10, dropKm: [20, 40] },
    });
    expect(far.cogsCents).toBeGreaterThan(near.cogsCents);
  });

  it("leaves a single drop exactly where it was", () => {
    // The loop and the per-drop measurement are the same journey when there is one drop, so
    // the change must not move a single-drop price by a cent.
    const loopOnly = priceQuote({ ...base, legsKm: [8.2, 12.5, 9.3] });
    const perDrop = priceQuote({
      ...base,
      legsKm: [8.2, 12.5, 9.3],
      billable: { overheadKm: 8.2 + 9.3, dropKm: [12.5] },
    });
    expect(perDrop.totalCents).toBe(loopOnly.totalCents);
    expect(perDrop.cogsCents).toBe(loopOnly.cogsCents);
  });

  it("still charges the flat handling fee per stop", () => {
    // Distance is not the only cost of a stop: finding it, parking, getting to the door.
    const q = priceQuote({ ...base, dropCount: 2, legsKm: [5, 20, 18, 5], billable });
    expect(q.lines.find((l) => l.code === "extra_drops")?.amountCents).toBe(4_500);
  });
});

const roundTo = (n: number) => Math.round(n);

/**
 * A share of what is being sent, charged on top of the delivery -- an integrated store's own
 * order total, most of the time, sent exactly as the ecommerce payload gave it to us.
 * Independent of liability cover: insuring the parcel and this are two different things
 * priced off the same declared value.
 */
describe("the order value fee", () => {
  it("charges a share of the declared value, whether or not cover was taken", () => {
    const q = priceQuote({
      ...base,
      options: { ...base.options, declaredValueCents: 100_000 },
    });
    expect(q.lines.find((l) => l.code === "order_value_fee")?.amountCents).toBe(2_000); // 2%
    expect(q.lines.some((l) => l.code === "liability_cover")).toBe(false);
  });

  it("stacks with liability cover rather than replacing it", () => {
    const q = priceQuote({
      ...base,
      options: { ...base.options, liabilityCover: true, declaredValueCents: 100_000 },
    });
    const byCode = Object.fromEntries(q.lines.map((l) => [l.code, l.amountCents]));
    expect(byCode["order_value_fee"]).toBe(2_000);
    expect(byCode["liability_cover"]).toBeGreaterThan(0);
  });

  it("charges nothing when no value was declared", () => {
    const q = priceQuote({ ...base, options: { ...base.options, declaredValueCents: 0 } });
    expect(q.lines.some((l) => l.code === "order_value_fee")).toBe(false);
  });

  it("is the operator's rate, not ours", () => {
    const free = priceQuote({
      ...base,
      rateCard: { ...card, orderValueFeeBps: 0 },
      options: { ...base.options, declaredValueCents: 100_000 },
    });
    expect(free.lines.some((l) => l.code === "order_value_fee")).toBe(false);

    const dearer = priceQuote({
      ...base,
      rateCard: { ...card, orderValueFeeBps: 500 }, // 5%
      options: { ...base.options, declaredValueCents: 100_000 },
    });
    expect(dearer.lines.find((l) => l.code === "order_value_fee")?.amountCents).toBe(5_000);
  });
});

describe("priceQuote", () => {
  it("prices a 30 km standard loop from cogs and margin, lines summing to the total", () => {
    const q = priceQuote(base);
    expect(q.distanceKm).toBe(30);
    expect(q.cogsCents).toBe(5_100); // 30 × R1.70
    // base = 5100 / 0.45 = 11333; fuel 4.5% = 510
    expect(q.lines.map((l) => [l.code, l.amountCents])).toEqual([
      ["distance", 11_333],
      ["fuel", 510],
      ["min_fee", 15_000 - 11_843],
    ]);
    expect(q.minFeeApplied).toBe(true);
    expect(q.subtotalCents).toBe(15_000);
    expect(q.vatCents).toBe(2_250);
    expect(q.totalCents).toBe(17_250);
    expect(q.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(q.subtotalCents);
  });

  it("applies service level multiplier and surcharge, extra drops, parcels and options", () => {
    const q = priceQuote({
      ...base,
      legsKm: [10, 20, 15, 25],
      dropCount: 2,
      serviceLevel: onDemand,
      parcels: [{ packageType: cake, quantity: 2 }],
      options: {
        liabilityCover: true,
        declaredValueCents: 200_000,
        earlyCollection: true,
        signatureOnDelivery: true,
        weddingVenue: false,
      },
    });
    // 70 km × 170 = 11900 cogs; /0.45 = 26444; ×1.5 = 39666; +5000 = 44666
    const byCode = Object.fromEntries(q.lines.map((l) => [l.code, l.amountCents]));
    expect(byCode["distance"]).toBe(44_666);
    expect(byCode["fuel"]).toBe(2_010);
    expect(byCode["extra_drops"]).toBe(4_500);
    expect(byCode["parcel:cake"]).toBe(4_000);
    expect(byCode["liability_cover"]).toBe(5_000); // 2.5% of R2000 > min R25
    expect(byCode["order_value_fee"]).toBe(4_000); // 2% of R2000, stacked with cover
    expect(byCode["early_collection"]).toBe(6_000);
    expect(byCode["signature"]).toBe(1_500);
    expect(byCode["min_fee"]).toBeUndefined();
    expect(q.subtotalCents).toBe(71_676);
    expect(q.totalCents).toBe(71_676 + 10_751);
    expect(q.marginBps).toBeGreaterThan(5_500); // options lift realised margin above target
  });

  it("charges no VAT when not registered", () => {
    const q = priceQuote({ ...base, vatBps: 0 });
    expect(q.vatCents).toBe(0);
    expect(q.totalCents).toBe(q.subtotalCents);
  });

  it("uses the liability minimum for low declared values", () => {
    const q = priceQuote({
      ...base,
      options: { ...base.options, liabilityCover: true, declaredValueCents: 10_000 },
    });
    expect(q.lines.find((l) => l.code === "liability_cover")?.amountCents).toBe(2_500);
  });

  it("is deterministic", () => {
    expect(priceQuote(base)).toEqual(priceQuote(base));
  });

  it("rejects degenerate loops", () => {
    expect(() => priceQuote({ ...base, legsKm: [5] })).toThrow();
    expect(() => priceQuote({ ...base, dropCount: 0 })).toThrow();
  });
});

describe("haversineKm", () => {
  it("measures Pretoria CBD to Centurion at roughly 15 km", () => {
    const km = haversineKm({ lat: -25.7479, lng: 28.2293 }, { lat: -25.8603, lng: 28.1894 });
    expect(km).toBeGreaterThan(12);
    expect(km).toBeLessThan(15);
  });
});

describe("date-conditional surcharges", () => {
  // Built, wired, and adding nothing — which is the whole point until the business says so.
  const weekendRun: PricingInput = {
    ...base,
    legsKm: [10, 20, 15, 25],
    dropCount: 2,
    dateFlags: { weekend: true, publicHoliday: false },
  };

  it("charges nothing extra on a weekend while the rate card carries zero", () => {
    const off = priceQuote(weekendRun);
    const weekday = priceQuote({ ...weekendRun, dateFlags: undefined });
    expect(off.totalCents).toBe(weekday.totalCents);
    expect(off.lines.some((l) => l.code === "weekend")).toBe(false);
  });

  it("adds a weekend line only once a rate card sets one, as its own explainable line", () => {
    const q = priceQuote({
      ...weekendRun,
      rateCard: { ...card, weekendSurchargeBps: 1_000, weekendSurchargeCents: 2_500 },
    });
    const weekday = priceQuote({ ...weekendRun, dateFlags: undefined });
    const distance = q.lines.find((l) => l.code === "distance")!.amountCents;
    // 10% of the distance component plus a flat R25.
    expect(q.lines.find((l) => l.code === "weekend")!.amountCents).toBe(
      Math.round(distance * 0.1) + 2_500,
    );
    expect(q.subtotalCents).toBeGreaterThan(weekday.subtotalCents);
    expect(q.lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(q.subtotalCents);
  });

  it("keeps a public holiday separate from a weekend so a price can say which it was", () => {
    const q = priceQuote({
      ...weekendRun,
      dateFlags: { weekend: true, publicHoliday: true },
      rateCard: {
        ...card,
        weekendSurchargeCents: 2_500,
        publicHolidaySurchargeCents: 7_500,
      },
    });
    expect(q.lines.find((l) => l.code === "weekend")!.amountCents).toBe(2_500);
    expect(q.lines.find((l) => l.code === "public_holiday")!.amountCents).toBe(7_500);
  });
});

describe("dateFlagsFor", () => {
  it("reads Saturday and Sunday as the weekend, whatever the machine's timezone is", () => {
    expect(dateFlagsFor("2026-10-03").weekend).toBe(true); // Saturday
    expect(dateFlagsFor("2026-10-04").weekend).toBe(true); // Sunday
    expect(dateFlagsFor("2026-10-05").weekend).toBe(false); // Monday
    expect(dateFlagsFor("2026-10-02").weekend).toBe(false); // Friday
  });

  it("only calls a date a public holiday when it is in the list it was given", () => {
    expect(dateFlagsFor("2026-12-25").publicHoliday).toBe(false);
    expect(dateFlagsFor("2026-12-25", ["2026-12-25"]).publicHoliday).toBe(true);
  });
});

describe("what a customer is allowed to see", () => {
  const full = {
    distanceKm: 23.4,
    legsKm: [8.1, 7.2, 8.1],
    cogsCents: 18_720,
    lines: [
      { code: "distance", label: "Standard · 23.4 km", amountCents: 24_000 },
      { code: "extra_drops", label: "1 extra drop", amountCents: 3_000 },
    ],
    subtotalCents: 27_000,
    vatBps: 1_500,
    vatCents: 4_050,
    totalCents: 31_050,
    minFeeApplied: false,
    directCostCents: 12_000,
    costFloorCents: 26_667,
    costFloorApplied: false,
    marginBps: 3_000,
  };

  it("drops every number that explains how the price was reached", () => {
    // From a distance and a price, our cost per kilometre is one division away. That is the
    // rate logic, and it is the one thing a competitor would actually want.
    const shown = toCustomerBreakdown(full) as Record<string, unknown>;
    for (const secret of ["distanceKm", "legsKm", "cogsCents", "marginBps"]) {
      expect(shown[secret], secret).toBeUndefined();
    }
  });

  it("keeps what the customer is actually buying", () => {
    const shown = toCustomerBreakdown(full);
    expect(shown.totalCents).toBe(31_050);
    expect(shown.vatCents).toBe(4_050);
    expect(shown.subtotalCents).toBe(27_000);
    expect(shown.lines.map((l) => l.code)).toEqual(["distance", "extra_drops"]);
  });

  it("folds a distance adjustment into the service line, at the same total", () => {
    // A customer sees one price for "Standard", not Standard plus a top-up for a long trip.
    const lifted = {
      ...full,
      lines: [
        ...full.lines,
        { code: "cost_floor_adjustment", label: "Distance adjustment", amountCents: 2_100 },
      ],
      subtotalCents: 29_100,
      costFloorApplied: true,
    };
    const shown = toCustomerBreakdown(lifted);
    expect(shown.lines).toEqual([
      { code: "distance", label: "Standard", amountCents: 26_100 },
      { code: "extra_drops", label: "1 extra drop", amountCents: 3_000 },
    ]);
    expect(shown.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(lifted.subtotalCents);
    // The full breakdown, which only we see, still says what happened.
    expect(lifted.lines.some((l) => l.code === "cost_floor_adjustment")).toBe(true);
  });

  it("strips a distance that an older quote baked into its label", () => {
    // Quotes priced before the label stopped carrying kilometres are still read back, and the
    // projection is the last thing between those rows and a browser.
    expect(toCustomerBreakdown(full).lines[0]!.label).toBe("Standard");
  });

  it("strips the distance however it was written", () => {
    const variants = [
      "Standard · 23.4 km",
      "Standard 23,4km",
      "Standard - 8 KM",
      "Express · 112.75 km",
    ];
    for (const label of variants) {
      const [line] = toCustomerBreakdown({
        ...full,
        lines: [{ code: "x", label, amountCents: 1 }],
      }).lines;
      expect(line!.label, label).not.toMatch(/\d|km/i);
    }
  });

  it("leaves a label alone when it names no distance", () => {
    const [line] = toCustomerBreakdown({
      ...full,
      lines: [{ code: "liability_cover", label: "Liability cover", amountCents: 1 }],
    }).lines;
    expect(line!.label).toBe("Liability cover");
  });
});

/**
 * The cost floor: what a delivery actually costs, enforced as a second minimum on top of
 * the flat one. Pinned against the published figures in "Delicate Engine pricing model"
 * (Oct 2026) -- the audit that found 636 of 1,657 deliveries cash-negative on direct cost
 * because nothing checked the price against what the job actually cost to run.
 */
// The document's own October 2026 figures, verbatim. Shared by both describe blocks below.
const october: CostModel = {
  fuelPriceCentsPerLitre: 3_025, // R30.25/L
  fuelConsumptionL100km: 7.5,
  vehicleWearCentsPerKm: 70, // R0.70/km
  driverCostCentsPerHour: 5_500, // R55.00/hour
  effectiveSpeedKmh: 35,
  collectionMinutes: 15,
  dropMinutes: 10,
  targetMarginBps: 5_500, // 55%
};

describe("the cost model", () => {
  it("derives c_var exactly as the document states it: R2.969 per km", () => {
    // 7.5 / 100 * 3025 + 70 = 226.875 + 70 = 296.875
    expect(variableCostCentsPerKm(october)).toBeCloseTo(296.875, 3);
  });

  it("turns a R150 direct cost into a R333 floor, the document's own worked example", () => {
    expect(costFloorCents(october, 15_000)).toBe(33_333);
  });

  it("caps an unreasonable margin rather than dividing by zero or going negative", () => {
    // 100% would divide by zero; comfortably over 100% would invert the price. Capped well
    // under 100%, same ceiling the rate card's own margin already uses.
    const reckless: CostModel = { ...october, targetMarginBps: 10_000 };
    expect(() => costFloorCents(reckless, 15_000)).not.toThrow();
    expect(costFloorCents(reckless, 15_000)).toBeGreaterThan(0);
  });
});

describe("the cost floor in a quote", () => {
  it("leaves an ordinary quote alone", () => {
    // base's own cost model is deliberately inert; nothing here should bind.
    const q = priceQuote(base);
    expect(q.costFloorApplied).toBe(false);
    expect(q.lines.some((l) => l.code === "cost_floor_adjustment")).toBe(false);
  });

  it("lifts an underpriced long haul to true cost -- the Crumble GF problem, priced", () => {
    // The document's own complaint: a Johannesburg collection, drops averaging well over
    // 100 km round trip, billed R134-R239 against a floor the document puts between R500
    // and R1,000. A cheap rate card (low cost/km, generous margin) cannot get near that
    // without the floor.
    const q = priceQuote({
      ...base,
      legsKm: [40, 35, 40], // 115 km round trip, as the document describes that account
      rateCard: { ...card, costPerKmCents: 50, marginBps: 2_000 }, // a badly underpriced card
      costModel: october,
    });
    expect(q.costFloorApplied).toBe(true);
    expect(q.lines.some((l) => l.code === "cost_floor_adjustment")).toBe(true);
    expect(q.subtotalCents).toBe(q.costFloorCents);
    expect(q.subtotalCents).toBeGreaterThan(50_000); // squarely in the document's R500-R1,000 range
  });

  it("never lets the realised margin fall short of the target, once it binds", () => {
    const q = priceQuote({
      ...base,
      legsKm: [40, 35, 40],
      rateCard: { ...card, costPerKmCents: 50, marginBps: 2_000 },
      costModel: october,
    });
    expect(q.costFloorApplied).toBe(true);
    // marginBps is computed on cogsCents (the rate card's own COGS line), which the floor
    // does not rewrite -- what it guarantees is that the price charged is never below cost
    // divided by (1 - target), which this checks directly.
    const impliedMargin = (q.subtotalCents - q.directCostCents) / q.subtotalCents;
    expect(impliedMargin).toBeGreaterThanOrEqual(0.549); // floating point, not a cent short
  });

  it("is the operator's cost model, not a constant -- a cheaper fleet needs a smaller floor", () => {
    const expensive = priceQuote({
      ...base,
      legsKm: [40, 35, 40],
      rateCard: { ...card, costPerKmCents: 50, marginBps: 2_000 },
      costModel: october,
    });
    const cheap = priceQuote({
      ...base,
      legsKm: [40, 35, 40],
      rateCard: { ...card, costPerKmCents: 50, marginBps: 2_000 },
      costModel: {
        fuelPriceCentsPerLitre: 1_500, // a far cheaper fuel index
        fuelConsumptionL100km: 5,
        vehicleWearCentsPerKm: 30,
        driverCostCentsPerHour: 3_000,
        effectiveSpeedKmh: 35,
        collectionMinutes: 15,
        dropMinutes: 10,
        targetMarginBps: 5_500,
      },
    });
    expect(cheap.costFloorCents).toBeLessThan(expensive.costFloorCents);
  });

  it("lets an exempt card price below cost, and still says what the job cost", () => {
    // The internal testing account: a card zeroed to nothing, so the whole booking flow can
    // be walked without money moving. Without the exemption the floor lifts it straight back
    // to the cost of the trip, which is the one thing a R0 test booking cannot have.
    const zeroed = {
      ...card,
      costPerKmCents: 0,
      marginBps: 0,
      minFeeCents: 0,
      fuelSurchargeBps: 0,
      orderValueFeeBps: 0,
      exemptFromCostFloor: true,
    };
    const q = priceQuote({ ...base, legsKm: [40, 35, 40], rateCard: zeroed, costModel: october });

    expect(q.subtotalCents).toBe(0);
    expect(q.totalCents).toBe(0);
    expect(q.costFloorApplied).toBe(false);
    expect(q.lines.some((l) => l.code === "cost_floor_adjustment")).toBe(false);
    // Still worked out and still recorded: an internal booking priced under cost should be
    // visible as exactly that, not indistinguishable from a cheap job.
    expect(q.costFloorCents).toBeGreaterThan(0);
    expect(q.directCostCents).toBeGreaterThan(0);
  });

  it("holds every ordinary card to the floor -- the exemption is off unless asked for", () => {
    // The same zeroed card without the flag. This is the regression that matters: if the
    // default ever flips, every underpriced card on the platform silently sells at a loss.
    const zeroed = {
      ...card,
      costPerKmCents: 0,
      marginBps: 0,
      minFeeCents: 0,
      fuelSurchargeBps: 0,
      orderValueFeeBps: 0,
    };
    expect(zeroed.exemptFromCostFloor).toBe(false);
    const q = priceQuote({ ...base, legsKm: [40, 35, 40], rateCard: zeroed, costModel: october });
    expect(q.costFloorApplied).toBe(true);
    expect(q.subtotalCents).toBe(q.costFloorCents);
    expect(q.subtotalCents).toBeGreaterThan(0);
  });

  it("records what the job actually cost on every quote, for later audit", () => {
    // base's own cost model is deliberately inert (see above), so a real one is needed here
    // -- this is checking that the figures are recorded at all, not that they bind.
    const q = priceQuote({ ...base, costModel: october });
    expect(q.directCostCents).toBeGreaterThan(0);
    expect(q.costFloorCents).toBeGreaterThan(0);
  });

  it("never reaches the customer: the floor's own figures are internal only", () => {
    const q = priceQuote({
      ...base,
      legsKm: [40, 35, 40],
      rateCard: { ...card, costPerKmCents: 50, marginBps: 2_000 },
      costModel: october,
    });
    const served = toCustomerBreakdown(q) as Record<string, unknown>;
    for (const secret of ["directCostCents", "costFloorCents", "costFloorApplied", "cogsCents"]) {
      expect(served[secret], `${secret} reached the customer`).toBeUndefined();
    }
    // The uplift is money on their total, so it is shown, but as part of the rate for the
    // service rather than as a separate "Distance adjustment" line.
    const shown = toCustomerBreakdown(q);
    expect(shown.lines.some((l) => l.code === "cost_floor_adjustment")).toBe(false);
    const service = q.lines.find((l) => l.code === "distance")!.amountCents;
    const uplift = q.lines.find((l) => l.code === "cost_floor_adjustment")!.amountCents;
    expect(shown.lines.find((l) => l.code === "distance")!.amountCents).toBe(service + uplift);
    expect(shown.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(shown.subtotalCents);
  });
});

describe("membership", () => {
  /*
    The cost model that actually binds, so the floor is in play. Without it the discount would
    be tested against a price nothing was protecting, which is the easy case.
  */
  const realCost: CostModel = {
    fuelPriceCentsPerLitre: 3_100,
    fuelConsumptionL100km: 7.5,
    vehicleWearCentsPerKm: 75,
    driverCostCentsPerHour: 1_500,
    effectiveSpeedKmh: 80,
    collectionMinutes: 15,
    dropMinutes: 10,
    targetMarginBps: 6_500,
  };
  const withCost = { ...base, costModel: realCost };

  it("takes the discount off after the floor, so a member always gets what they pay for", () => {
    const full = priceQuote(withCost);
    const member = priceQuote({
      ...withCost,
      membership: { ...NO_MEMBERSHIP, discountBps: 4_000 },
    });

    // The floor binds on this route, which is exactly the case that used to swallow a
    // surcharge whole. The discount has to survive it or the membership is a lie.
    expect(full.costFloorApplied).toBe(true);
    expect(member.subtotalCents).toBe(full.subtotalCents - member.membershipDiscountCents);
    expect(member.membershipDiscountCents).toBe(Math.round(full.subtotalCents * 0.4));
    expect(member.subtotalCents).toBeLessThan(full.subtotalCents);
  });

  it("still clears the direct cost at the deepest tier", () => {
    // 40% off a price set at cost ÷ 0.35 leaves about 42%. If this ever goes negative the
    // business is paying people to take deliveries.
    const member = priceQuote({
      ...withCost,
      membership: { ...NO_MEMBERSHIP, discountBps: 4_000 },
    });
    expect(member.subtotalCents).toBeGreaterThan(member.directCostCents);
  });

  it("shows the customer what their membership saved them", () => {
    const member = priceQuote({
      ...withCost,
      membership: { ...NO_MEMBERSHIP, discountBps: 2_500 },
    });
    const line = member.lines.find((l) => l.code === "membership_discount");
    expect(line).toBeDefined();
    expect(line!.amountCents).toBeLessThan(0);
  });

  it("waives the holiday surcharge for a tier that promises it, rather than crediting it back", () => {
    const holiday = { weekend: false, publicHoliday: true };
    const surcharged = { ...card, publicHolidaySurchargeCents: 5_000 };
    const nonMember = priceQuote({ ...withCost, rateCard: surcharged, dateFlags: holiday });
    const member = priceQuote({
      ...withCost,
      rateCard: surcharged,
      dateFlags: holiday,
      membership: { ...NO_MEMBERSHIP, waivesHolidaySurcharge: true },
    });
    expect(nonMember.lines.some((l) => l.code === "public_holiday")).toBe(true);
    // Absent, not refunded: showing a fee and then undoing it invites the question.
    expect(member.lines.some((l) => l.code === "public_holiday")).toBe(false);
  });

  it("waives every surcharge at the tier that promises zero of them", () => {
    const card2 = {
      ...card,
      weekendSurchargeCents: 4_000,
      publicHolidaySurchargeCents: 5_000,
      timedWindowSurchargeCents: 3_000,
    };
    const both = { weekend: true, publicHoliday: true };
    const member = priceQuote({
      ...withCost,
      rateCard: card2,
      dateFlags: both,
      timedWindow: true,
      membership: { ...NO_MEMBERSHIP, waivesAllSurcharges: true },
    });
    for (const code of ["weekend", "public_holiday", "timed_window"]) {
      expect(member.lines.some((l) => l.code === code)).toBe(false);
    }
  });

  it("leaves the weekend surcharge alone for a tier that only covers holidays", () => {
    const member = priceQuote({
      ...withCost,
      rateCard: { ...card, weekendSurchargeCents: 4_000 },
      dateFlags: { weekend: true, publicHoliday: false },
      membership: { ...NO_MEMBERSHIP, waivesHolidaySurcharge: true },
    });
    expect(member.lines.some((l) => l.code === "weekend")).toBe(true);
  });

  it("changes nothing at all for someone who is not a member", () => {
    const q = priceQuote(withCost);
    expect(q.membershipDiscountCents).toBe(0);
    expect(q.lines.some((l) => l.code === "membership_discount")).toBe(false);
  });
});

describe("driver earnings", () => {
  const rules = { driverShareBps: 3_000 };

  it("is the driver's share of the charge excluding VAT, after fuel", () => {
    // R500 charged, R32,40 of fuel: 30% of R467,60.
    expect(driverEarningCents(rules, 50_000, 3_240)).toBe(14_028);
  });

  it("never goes negative when fuel cost more than the charge", () => {
    expect(driverEarningCents(rules, 2_000, 5_000)).toBe(0);
  });

  it("pays nothing until a share is set", () => {
    expect(driverEarningCents({ driverShareBps: 0 }, 50_000, 3_240)).toBe(0);
  });

  it("reads a rule saved under the old per-drop shape as no share, not an error", () => {
    const old = { driverEarningPerDropCents: 4_500, driverEarningPerKmCents: 0 };
    expect(SettlementRules.parse(old).driverShareBps).toBe(0);
  });
});
