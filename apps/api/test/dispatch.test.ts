import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  auditLog,
  driverDevices as driverDevicesTable,
  journals as journalsTable,
  outboxMessages,
  settlements as settlementsTable,
  shipmentEvents as shipmentEventsTable,
  users,
  walletEntries,
} from "@delicate/db";
import type {
  Booking,
  CatalogResponse,
  Driver,
  DriverDay,
  Quote,
  Settlement,
  WalletSummary,
} from "@delicate/contracts";
import { createHarness, USERS, type Harness } from "./harness.js";
import { WalletService } from "../src/modules/wallet/wallet.service.js";
import { Clock } from "../src/infra/clock.js";
import { OutboxService } from "../src/infra/outbox.service.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";

const MENLYN = { lat: -25.7826, lng: 28.2755 };
const CENTURION = { lat: -25.8603, lng: 28.1894 };
const HATFIELD = { lat: -25.7487, lng: 28.2384 };
const addr = (formatted: string, location: { lat: number; lng: number }, suburb: string) => ({
  formatted,
  line1: null,
  suburb,
  city: "Pretoria",
  postalCode: null,
  country: "ZA",
  location,
  placeId: null,
});
/** Fuel is derived from the seeded cost model: 7.5 L/100 km at 3 100 c/L. */
const FUEL_CENTS_PER_KM = (7.5 / 100) * 3_100;
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const DRIVER_USER = {
  id: "10000000-0000-4000-8000-000000000020",
  email: "sipho@delicatecourier.local",
};

describe("fleet, dispatch & settlement", () => {
  let h: Harness;
  let wallet: WalletService;
  let ledger: LedgerService;
  let owner: string;
  let dispatcher: string;
  let driverToken: string;
  let accountId: string;
  let cakeId: string;
  let driver: Driver;
  const TODAY = "2026-09-23"; // Wednesday, on-demand bookings land today
  const SLOT = { date: "2026-09-24", windowKey: "std_morning" };

  beforeAll(async () => {
    h = await createHarness();
    wallet = h.app.get(WalletService);
    ledger = h.app.get(LedgerService);
    h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    owner = await h.tokenFor(USERS.alice);
    dispatcher = await h.tokenFor(USERS.admin);
    driverToken = await h.tokenFor(DRIVER_USER);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await h.db.db.insert(users).values({ ...USERS.admin, platformRole: "dispatcher" });
    const acc = await h
      .http()
      .post("/v1/accounts")
      .set("Authorization", `Bearer ${owner}`)
      .send({ name: "Honey Bee", type: "business", organization: { name: "Honey Bee Bakers" } });
    accountId = acc.body.id;
    await wallet.adjust(accountId, 500_000, "test funds");
    cakeId = ((await h.http().get("/v1/public/catalog")).body as CatalogResponse).packageTypes.find(
      (p) => p.code === "cake_single",
    )!.id;

    const veh = await h
      .http()
      .post("/v1/admin/fleet/vehicles")
      .set("Authorization", `Bearer ${dispatcher}`)
      .send({
        registration: "DC 01 GP",
        make: "Toyota",
        model: "Quantum",
        fuelType: "petrol",
        litresPer100Km: 11,
      });
    const d = await h
      .http()
      .post("/v1/admin/fleet/drivers")
      .set("Authorization", `Bearer ${dispatcher}`)
      .send({
        email: DRIVER_USER.email,
        fullName: "Sipho Dlamini",
        phone: "0831234567",
        vehicleId: veh.body.id,
        dailyStopCapacity: 10,
      });
    expect(d.status).toBe(201);
    driver = d.body;
  });

  const asOwner = () => ({ Authorization: `Bearer ${owner}`, "X-Account-Id": accountId });
  const asDriver = () => ({ Authorization: `Bearer ${driverToken}` });
  const asDispatcher = () => ({ Authorization: `Bearer ${dispatcher}` });

  async function book(serviceLevelCode: "standard" | "on_demand", drops = 1): Promise<Booking> {
    const q = (
      await h
        .http()
        .post("/v1/account/quotes")
        .set(asOwner())
        .send({
          serviceLevelCode,
          collection: {
            address: addr("Honey Bee, Menlyn", MENLYN, "Menlyn"),
            contact: { name: "Baker", phone: "0821111111", email: null },
            instructions: null,
          },
          drops: [
            {
              address: addr("12 Oak St, Centurion", CENTURION, "Centurion"),
              recipient: { name: "Jane", phone: "0821234567", email: null },
              instructions: null,
              parcels: [
                { packageTypeId: cakeId, quantity: 1, weightKg: null, description: "Cake" },
              ],
            },
            {
              address: addr("5 Burnett St, Hatfield", HATFIELD, "Hatfield"),
              recipient: { name: "John", phone: "0827654321", email: null },
              instructions: null,
              parcels: [
                { packageTypeId: cakeId, quantity: 1, weightKg: null, description: "Cake" },
              ],
            },
          ].slice(0, drops),
          options: {},
        })
    ).body as Quote;
    const res = await h
      .http()
      .post("/v1/account/bookings")
      .set(asOwner())
      .send({ quoteId: q.id, slot: serviceLevelCode === "standard" ? SLOT : undefined });
    expect(res.status).toBe(201);
    return res.body as Booking;
  }

  it("links a driver to their login by email and gates driver endpoints", async () => {
    const me = await h.http().get("/v1/driver/me").set(asDriver());
    expect(me.status).toBe(200);
    expect(me.body.driver.id).toBe(driver.id);
    expect(me.body.driver.userId).toBe(DRIVER_USER.id);
    expect(me.body).toMatchObject({ owedEarningsCents: 0, owedFuelCents: 0 });
    const notDriver = await h.http().get("/v1/driver/me").set("Authorization", `Bearer ${owner}`);
    expect(notDriver.status).toBe(403);
  });

  it("auto-assigns on booking confirmation to a driver with a shift and capacity; dispatcher can override", async () => {
    const b = await book("on_demand");
    // no shift today → nobody available → stays booked
    expect(await h.dispatcher.tick()).toBeGreaterThan(0);
    let s = await h.http().get(`/v1/admin/shipments/${b.shipments[0]!.id}`).set(asDispatcher());
    expect(s.body.status).toBe("booked");
    expect(
      (await h.http().get("/v1/admin/dispatch/unassigned").set(asDispatcher())).body,
    ).toHaveLength(1);

    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);
    const auto = await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/auto-assign`)
      .set(asDispatcher());
    expect(auto.status).toBe(201);
    expect(auto.body).toMatchObject({ driverId: driver.id, source: "auto", active: true });
    expect(auto.body.plannedKm).toBeGreaterThan(10);
    s = await h.http().get(`/v1/admin/shipments/${b.shipments[0]!.id}`).set(asDispatcher());
    expect(s.body.status).toBe("assigned");

    // a second driver, further away and busier, is ranked second; dispatcher can still pick them
    const d2 = (
      await h.http().post("/v1/admin/fleet/drivers").set(asDispatcher()).send({
        email: "thabo@delicatecourier.local",
        fullName: "Thabo M",
        phone: "0830000000",
        homeBase: HATFIELD,
      })
    ).body as Driver;
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: d2.id, date: TODAY });
    const cands = await h
      .http()
      .get(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/candidates`)
      .set(asDispatcher());
    expect(cands.body.map((c: { driverId: string }) => c.driverId)).toContain(d2.id);
    const over = await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/assign`)
      .set(asDispatcher())
      .send({ driverId: d2.id, note: "Sipho is running late" });
    expect(over.body).toMatchObject({ driverId: d2.id, source: "dispatcher" });
    // the day view follows the active assignment
    expect(
      ((await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay).stops,
    ).toHaveLength(0);
  });

  /*
    A small fleet does not want a scoring function choosing for it: one person is out all day
    doing the work, and the dispatcher moves a stop off them when there is a reason to.
  */
  describe("money moves when the booking is paid for", () => {
    /*
      The cash is in the bank the day the customer pays, so it is recognised that day.

      Waiting for the delivery meant a booking months out contributed nothing to any view
      until the van arrived -- money already banked, invisible to the people deciding what
      they could spend on fuel this morning.
    */
    it("recognises revenue and earmarks the cost at booking, before anyone drives", async () => {
      const b = await book("standard", 2);
      expect(await h.dispatcher.tick()).toBeGreaterThan(0);

      // The wallet is charged now, not held indefinitely against a delivery that has not run.
      const w = (await h.http().get("/v1/account/wallet").set(asOwner())).body as WalletSummary;
      expect(w.balanceCents).toBe(500_000 - b.totalCents);
      expect(w.heldCents).toBe(0);

      expect(await ledger.balance("REVENUE", "company", null)).toBe(-b.breakdown.subtotalCents);
      expect((await ledger.trialBalance()).totalCents).toBe(0);

      // The cost is owed to nobody in particular yet: no driver has been given the job.
      const pooledFuel = -(await ledger.balance("FUEL_PAYABLE", "company", null));
      const pooledEarnings = -(await ledger.balance("DRIVER_EARNINGS_PAYABLE", "company", null));
      expect(pooledFuel).toBeGreaterThan(0);
      expect(pooledEarnings).toBeGreaterThan(0);

      const settled = (
        await h
          .http()
          .get(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/settlement`)
          .set(asDispatcher())
      ).body.settlement as Settlement;
      // Pre-settled: the money has moved, the delivery has not happened.
      expect(settled.settledAt).toBeNull();
      expect(settled.actualKm).toBeNull();
      expect(settled.driverId).toBeNull();
      expect(settled.presettledAt).not.toBeNull();
    });

    it("gives all of it back when the booking is cancelled", async () => {
      const b = await book("standard", 2);
      expect(await h.dispatcher.tick()).toBeGreaterThan(0);

      await h
        .http()
        .post(`/v1/account/bookings/${b.id}/cancel`)
        .set(asOwner())
        .send({ reason: "customer changed their mind" })
        .expect(201);
      await h.dispatcher.tick();

      // Recognising money at booking is only safe if cancelling unrecognises it.
      const w = (await h.http().get("/v1/account/wallet").set(asOwner())).body as WalletSummary;
      expect(w.balanceCents).toBe(500_000);
      expect(await ledger.balance("REVENUE", "company", null)).toBeCloseTo(0);
      expect(-(await ledger.balance("FUEL_PAYABLE", "company", null))).toBeCloseTo(0);
      expect((await ledger.trialBalance()).totalCents).toBe(0);

      // Given back once in the books as well as in the wallet: what we owe them is what they see.
      const owed = async () =>
        -(await ledger.balance("CUSTOMER_PREPAID_LIABILITY", "account", accountId));
      expect(await owed()).toBe(500_000);
      expect(await ledger.balance("ADJUSTMENTS", "company", null)).toBe(500_000);
      const refunds = await h.db.db
        .select()
        .from(walletEntries)
        .where(eq(walletEntries.kind, "refund"));
      expect(refunds.map((r) => r.reference).sort()).toEqual(
        b.shipments.map((s) => s.waybill).sort(),
      );

      // The outbox delivers at least once. A second delivery gives nothing more back.
      await h.db.db
        .update(outboxMessages)
        .set({ status: "pending", nextAttemptAt: new Date(0) })
        .where(eq(outboxMessages.eventType, "shipment.status_changed"));
      expect(await h.dispatcher.tick()).toBeGreaterThan(0);
      expect((await wallet.summary(accountId)).balanceCents).toBe(500_000);
      expect(await owed()).toBe(500_000);
    });

    it("charges nothing when the booking is cancelled before the worker reaches it", async () => {
      // With a main driver every new booking is theirs, so the worker will try to assign this.
      await h
        .http()
        .put("/v1/admin/fleet/drivers/main")
        .set(asDispatcher())
        .send({ driverId: driver.id })
        .expect(200);
      const b = await book("standard", 2);
      await h
        .http()
        .post(`/v1/account/bookings/${b.id}/cancel`)
        .set(asOwner())
        .send({ reason: "booked twice by mistake" })
        .expect(201);
      expect(await h.dispatcher.tick()).toBeGreaterThan(0);

      const w = await wallet.summary(accountId);
      expect(w.balanceCents).toBe(500_000);
      expect(w.heldCents).toBe(0);
      expect(await h.db.db.$count(settlementsTable)).toBe(0);
      expect(-(await ledger.balance("CUSTOMER_PREPAID_LIABILITY", "account", accountId))).toBe(
        500_000,
      );
      // The booking's own event is dealt with, not left retrying a charge that cannot happen.
      const [confirmed] = await h.db.db
        .select()
        .from(outboxMessages)
        .where(eq(outboxMessages.eventType, "booking.confirmed"));
      expect(confirmed).toMatchObject({ status: "delivered", lastError: null });
    });
  });

  describe("the main driver", () => {
    it("takes new work, whoever is nearer", async () => {
      // Somebody closer to the collection, so the scoring would not pick our main driver.
      const nearby = (
        await h.http().post("/v1/admin/fleet/drivers").set(asDispatcher()).send({
          email: "nearby@delicatecourier.local",
          fullName: "Nearby N",
          phone: "0830000001",
          homeBase: MENLYN,
        })
      ).body as Driver;
      for (const id of [driver.id, nearby.id]) {
        await h
          .http()
          .post("/v1/admin/fleet/shifts")
          .set(asDispatcher())
          .send({ driverId: id, date: TODAY });
      }

      await h
        .http()
        .put("/v1/admin/fleet/drivers/main")
        .set(asDispatcher())
        .send({ driverId: driver.id })
        .expect(200);

      const b = await book("standard");
      const auto = await h
        .http()
        .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/auto-assign`)
        .set(asDispatcher());
      expect(auto.status).toBe(201);
      expect(auto.body.driverId).toBe(driver.id);
    });

    it("is one person at a time, and can be nobody", async () => {
      const other = (
        await h.http().post("/v1/admin/fleet/drivers").set(asDispatcher()).send({
          email: "other@delicatecourier.local",
          fullName: "Other O",
          phone: "0830000002",
        })
      ).body as Driver;

      const set = (driverId: string | null) =>
        h.http().put("/v1/admin/fleet/drivers/main").set(asDispatcher()).send({ driverId });

      await set(driver.id).expect(200);
      const after = (await set(other.id).expect(200)).body as Driver[];
      // Naming a second stands the first one down in the same breath.
      expect(after.filter((d) => d.isMain).map((d) => d.id)).toEqual([other.id]);

      const none = (await set(null).expect(200)).body as Driver[];
      expect(none.some((d) => d.isMain)).toBe(false);
    });
  });

  it("driver works a two-drop booking end to end; each drop settles; the wallet is charged once; the books balance", async () => {
    const b = await book("on_demand", 2);
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY });
    for (const s of b.shipments)
      await h
        .http()
        .post(`/v1/admin/dispatch/shipments/${s.id}/auto-assign`)
        .set(asDispatcher())
        .expect(201);

    // The work is theirs the moment dispatch assigns it. There is nothing to press first: a
    // driver standing at the collection should not be refused by their own app.
    const day = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    expect(day.stops.map((s) => s.kind)).toEqual(["collection", "drop", "drop"]);
    expect(day.stops[0]!.shipments).toHaveLength(2);
    expect(day.progress.all).toEqual({ total: 3, done: 0, outstanding: 3 });
    expect(day.progress.allDone).toBe(false);

    const collected = await h
      .http()
      .post("/v1/driver/collect")
      .set(asDriver())
      .send({ bookingId: b.id, location: MENLYN });
    expect(collected.status).toBe(201);
    expect(collected.body.every((s: { status: string }) => s.status === "collected")).toBe(true);

    // simulate a GPS trail Menlyn → Centurion so actual km comes from the trail
    await h
      .http()
      .post("/v1/driver/location")
      .set(asDriver())
      .send({
        pings: [
          { location: MENLYN, recordedAt: new Date(Date.now() - 60_000).toISOString() },
          {
            location: { lat: -25.82, lng: 28.23 },
            recordedAt: new Date(Date.now() - 30_000).toISOString(),
          },
          { location: CENTURION, recordedAt: new Date().toISOString() },
        ],
      })
      .expect(202);

    const noPod = await h
      .http()
      .post("/v1/driver/deliver")
      .set(asDriver())
      .send({ shipmentId: b.shipments[0]!.id, receivedBy: "Jane" });
    expect(noPod.status).toBe(422);

    const d1 = await h.http().post("/v1/driver/deliver").set(asDriver()).send({
      shipmentId: b.shipments[0]!.id,
      receivedBy: "Jane",
      photoDataUrl: PNG,
      location: CENTURION,
    });
    expect(d1.status).toBe(201);
    expect(d1.body.shipment.status).toBe("delivered");
    expect(d1.body.pod).toMatchObject({ receivedBy: "Jane", hasPhoto: true, hasSignature: false });

    // first drop settled; wallet still only holds (booking not complete)
    const s1 = (
      await h
        .http()
        .get(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/settlement`)
        .set(asDispatcher())
    ).body.settlement as Settlement;
    expect(s1.driverId).toBe(driver.id);
    expect(s1.actualKm).toBeGreaterThan(5);
    expect(s1.revenueCents + s1.vatCents).toBe(
      Math.floor(b.breakdown.subtotalCents / 2) + Math.floor(b.breakdown.vatCents / 2),
    );
    // The seeded 30% of the drop's charge excluding VAT, after its fuel.
    expect(s1.driverEarningCents).toBe(
      Math.round(((s1.revenueCents - s1.fuelCostCents) * 3_000) / 10_000),
    );
    expect(s1.fuelCostCents).toBe(Math.round(s1.actualKm! * FUEL_CENTS_PER_KM));

    expect(s1.marginCents).toBe(s1.revenueCents - s1.fuelCostCents - s1.driverEarningCents);
    let w = (await h.http().get("/v1/account/wallet").set(asOwner())).body as WalletSummary;
    expect(w).toMatchObject({ balanceCents: 500_000, heldCents: b.totalCents });

    const d2 = await h.http().post("/v1/driver/deliver").set(asDriver()).send({
      shipmentId: b.shipments[1]!.id,
      receivedBy: "John",
      signatureDataUrl: PNG,
      actualKm: 9.4,
    });
    expect(d2.status).toBe(201);
    const s2 = (
      await h
        .http()
        .get(`/v1/admin/dispatch/shipments/${b.shipments[1]!.id}/settlement`)
        .set(asDispatcher())
    ).body.settlement as Settlement;
    expect(s2.actualKm).toBe(9.4);
    expect(s1.revenueCents + s2.revenueCents).toBe(b.breakdown.subtotalCents);
    expect(s1.vatCents + s2.vatCents).toBe(b.breakdown.vatCents);

    // booking complete → hold captured for exactly the total, once
    w = (await h.http().get("/v1/account/wallet").set(asOwner())).body as WalletSummary;
    expect(w).toMatchObject({ balanceCents: 500_000 - b.totalCents, heldCents: 0 });
    expect(await h.db.db.$count(walletEntries, eq(walletEntries.kind, "charge"))).toBe(1);
    expect(
      ((await h.http().get(`/v1/account/bookings/${b.id}`).set(asOwner())).body as Booking).status,
    ).toBe("completed");

    // driver sees what they are owed; the ledger balances; liability matches the wallet
    const me = await h.http().get("/v1/driver/me").set(asDriver());
    expect(me.body.owedEarningsCents).toBe(s1.driverEarningCents + s2.driverEarningCents);
    expect(me.body.owedFuelCents).toBe(s1.fuelCostCents + s2.fuelCostCents);
    const tb = await ledger.trialBalance();
    expect(tb.totalCents).toBe(0);
    expect(await ledger.balance("CUSTOMER_PREPAID_LIABILITY", "account", accountId)).toBe(
      -(500_000 - b.totalCents),
    );
    expect(await ledger.balance("REVENUE", "company", null)).toBe(-b.breakdown.subtotalCents);
    // toBeCloseTo rather than toBe: with VAT off, both sides are zero, and -0 !== 0 under toBe's
    // Object.is comparison -- a sign distinction that means nothing for a cents amount.
    expect(await ledger.balance("VAT_OUTPUT", "company", null)).toBeCloseTo(-b.breakdown.vatCents);

    // Replaying the delivery cannot double-settle. It used to be refused with a 409; now the
    // phone's retry is answered with the proof already on file — same result, no second journal.
    const again = await h
      .http()
      .post("/v1/driver/deliver")
      .set(asDriver())
      .send({ shipmentId: b.shipments[1]!.id, receivedBy: "John", signatureDataUrl: PNG });
    expect(again.status).toBe(201);
    expect(again.body.shipment.status).toBe("delivered");
    expect(again.body.pod.receivedBy).toBe("John");
    expect(await ledger.balance("REVENUE", "company", null)).toBe(-b.breakdown.subtotalCents);
    expect((await ledger.trialBalance()).totalCents).toBe(0);

    // The day is finished, and the driver is told so rather than being shown an empty list.
    const done = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    expect(done.progress.allDone).toBe(true);
    expect(done.progress.deliveries.done).toBe(2);
    expect(done.stops.every((x) => x.done)).toBe(true);

    // An odometer reading is volunteered, not demanded, and nothing the driver did today
    // required one. So the first reading is the opening one however late it is given...
    const opening = await h
      .http()
      .post("/v1/driver/odometer")
      .set(asDriver())
      .send({ odometerKm: 120_400.5, fuelPct: 70 });
    expect(opening.status).toBe(201);
    expect(opening.body.startOdometerKm).toBe(120_400.5);
    expect(opening.body.endOdometerKm).toBeNull();

    // ...and a later one closes the pair, so the day still spans the van's running.
    const closing = await h
      .http()
      .post("/v1/driver/odometer")
      .set(asDriver())
      .send({ odometerKm: 120_452.1, fuelPct: 55 });
    expect(closing.body.startOdometerKm).toBe(120_400.5);
    expect(closing.body.endOdometerKm).toBe(120_452.1);
    const fuel = await h.http().post("/v1/driver/fuel").set(asDriver()).send({
      litres: 30.5,
      amountCents: 68_000,
      odometerKm: 120_452,
      station: "Engen Menlyn",
      receiptDataUrl: PNG,
    });
    expect(fuel.status).toBe(201);
    expect(fuel.body.hasReceipt).toBe(true);
  });

  it("pays fuel on the plan when the trail has a drive missing from it", async () => {
    // What the web driver app does by its nature: it reports at the collection, goes silent
    // while the driver is in Maps, and reports again at the door.
    const b = await book("on_demand");
    const id = b.shipments[0]!.id;
    const assigned = await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${id}/assign`)
      .set(asDispatcher())
      .send({ driverId: driver.id });
    expect(assigned.status).toBe(201);
    await h
      .http()
      .post("/v1/driver/collect")
      .set(asDriver())
      .send({ bookingId: b.id, location: MENLYN })
      .expect(201);

    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await h.db.db
      .update(shipmentEventsTable)
      .set({ occurredAt: ago(40) })
      .where(eq(shipmentEventsTable.status, "collected"));
    const near = { lat: MENLYN.lat + 0.001, lng: MENLYN.lng };
    await h
      .http()
      .post("/v1/driver/location")
      .set(asDriver())
      .send({
        pings: [
          { location: MENLYN, recordedAt: ago(39).toISOString() },
          { location: near, recordedAt: ago(38).toISOString() },
          { location: CENTURION, recordedAt: ago(1).toISOString() },
        ],
      })
      .expect(202);
    await h
      .http()
      .post("/v1/driver/deliver")
      .set(asDriver())
      .send({ shipmentId: id, receivedBy: "Jane", photoDataUrl: PNG, location: CENTURION })
      .expect(201);

    const settled = (
      await h.http().get(`/v1/admin/dispatch/shipments/${id}/settlement`).set(asDispatcher())
    ).body.settlement as Settlement;
    // The straight line is about twelve kilometres; the road, which the plan knows, is more.
    expect(settled.actualKm).toBe(settled.plannedKm);
    expect(settled.fuelCostCents).toBe(Math.round(settled.plannedKm * FUEL_CENTS_PER_KM));
    expect((await ledger.trialBalance()).totalCents).toBe(0);
  });

  it("lets a driver move a shipment along their own statuses, and refuses the rest", async () => {
    const b = await book("on_demand");
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/auto-assign`)
      .set(asDispatcher())
      .expect(201);
    const id = b.shipments[0]!.id;
    const setStatus = (status: string, extra: Record<string, unknown> = {}) =>
      h
        .http()
        .post("/v1/driver/status")
        .set(asDriver())
        .send({ shipmentId: id, status, ...extra });

    // Not yet collected: there is nowhere to go from `assigned` but into the driver's hands,
    // and the refusal says which state it is actually in rather than only that it was refused.
    const early = await setStatus("out_for_delivery");
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("invalid_transition");

    await h.http().post("/v1/driver/collect").set(asDriver()).send({ bookingId: b.id }).expect(201);

    const held = await setStatus("on_hold", { note: "Gate code needed" });
    expect(held.status).toBe(201);
    expect(held.body.status).toBe("on_hold");

    const out = await setStatus("out_for_delivery", { location: MENLYN });
    expect(out.status).toBe(201);
    expect(out.body.status).toBe("out_for_delivery");

    // A delivery carries proof, so it is not reachable as a bare status change however the
    // request is shaped. The message says where to go instead.
    const sneaky = await setStatus("delivered");
    expect(sneaky.status).toBe(403);
    expect(sneaky.body.message).toContain("proof");

    // Ending the job bears on what the customer is charged, so it is not the driver's to make.
    const returned = await setStatus("returned_to_sender");
    expect(returned.status).toBe(403);

    // Every step shows on the public timeline, in the order it happened. Only the status and
    // the time: the driver's own note ("Gate code needed") stays off a page anyone holding a
    // waybill can open, and the waybills are sequential.
    const view = (await h.http().get(`/v1/public/track/${b.shipments[0]!.waybill}`)).body as {
      timeline: { status: string }[];
    };
    const steps = view.timeline.map((t) => t.status);
    expect(steps).toEqual(["booked", "assigned", "collected", "on_hold", "out_for_delivery"]);
    expect(JSON.stringify(view)).not.toContain("Gate code needed");

    // The note is kept, though — on the event, where staff and the customer's own email read
    // it from.
    const events = await h.db.db
      .select()
      .from(shipmentEventsTable)
      .where(eq(shipmentEventsTable.shipmentId, id));
    expect(events.map((e) => `${e.status}:${e.note}`)).toContain("on_hold:Gate code needed");
    expect(events.map((e) => `${e.status}:${e.note}`)).toContain(
      "out_for_delivery:Out for delivery",
    );
  });

  it("lets the office mark an assigned shipment delivered, and still pays the driver", async () => {
    // The driver's phone died, but the cake arrived. The office records it without stepping
    // through "collected", and the delivery settles exactly as one from the app would.
    const b = await book("on_demand");
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/auto-assign`)
      .set(asDispatcher())
      .expect(201);
    const id = b.shipments[0]!.id;

    // The driver still cannot skip ahead; the office can.
    expect(
      (
        await h
          .http()
          .post("/v1/driver/status")
          .set(asDriver())
          .send({ shipmentId: id, status: "out_for_delivery" })
      ).status,
    ).toBe(409);
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${id}/status`)
      .set(asDispatcher())
      .send({ status: "delivered", note: "Driver's phone died; customer confirmed by phone" })
      .expect(201);

    const shipment = await h.http().get(`/v1/admin/shipments/${id}`).set(asDispatcher());
    expect(shipment.body.status).toBe("delivered");
    const settlement = (
      await h.http().get(`/v1/admin/dispatch/shipments/${id}/settlement`).set(asDispatcher())
    ).body.settlement as Settlement;
    expect(settlement.driverId).toBe(driver.id);
    expect(settlement.driverEarningCents).toBe(
      Math.round(((settlement.revenueCents - settlement.fuelCostCents) * 3_000) / 10_000),
    );
    expect(settlement.driverEarningCents).toBeGreaterThan(0);
  });

  it("lets the office send an assigned shipment straight out for delivery", async () => {
    const b = await book("on_demand");
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/status`)
      .set(asDispatcher())
      .send({ status: "assigned" })
      .expect(201);
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/status`)
      .set(asDispatcher())
      .send({ status: "out_for_delivery" })
      .expect(201);
    // A move the office cannot make is still refused, with the reason.
    const bad = await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/status`)
      .set(asDispatcher())
      .send({ status: "booked" });
    expect(bad.status).toBe(409);
    expect(bad.body.code).toBe("invalid_transition");
  });

  it("will not let a driver touch a shipment that is not theirs", async () => {
    const b = await book("on_demand");
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);
    // Assigned to nobody, so not to this driver either.
    const res = await h
      .http()
      .post("/v1/driver/status")
      .set(asDriver())
      .send({ shipmentId: b.shipments[0]!.id, status: "out_for_delivery" });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain("not assigned to you");
  });

  it("has nowhere to put an odometer reading from a driver nobody rostered, and says so", async () => {
    // The app turns this empty answer into a sentence. If it came back as an object instead,
    // the driver would be told the reading was saved when there was no day to save it against.
    const res = await h
      .http()
      .post("/v1/driver/odometer")
      .set(asDriver())
      .send({ odometerKm: 1_000 });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({});
    expect(res.text).toBe("");
  });

  it("clocks a driver on with one press, and will not do it behind their back", async () => {
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);

    // Rostered but no sign of the van yet: on the roster, not yet on the road.
    const rostered = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    expect(rostered.shift?.status).toBe("scheduled");
    expect(rostered.shift?.startedAt).toBeNull();

    // A position used to open the shift by itself. It must not: a start button that has
    // already been pressed by the app before the driver reaches it is decoration, and a
    // driver's location before they clock on is their own time.
    await h
      .http()
      .post("/v1/driver/location")
      .set(asDriver())
      .send({ pings: [{ location: MENLYN, recordedAt: new Date().toISOString() }] })
      .expect(202);
    const pinged = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    expect(pinged.shift?.status).toBe("scheduled");
    expect(pinged.shift?.startedAt).toBeNull();

    // One button, and nothing in the body to fill in.
    const started = await h.http().post("/v1/driver/shift/start").set(asDriver()).send({});
    expect(started.status).toBe(201);
    expect(started.body.status).toBe("open");
    expect(started.body.startedAt).toBeTruthy();
    expect(started.body.startOdometerKm).toBeNull(); // no mileage asked for, none recorded
    const firstStart = started.body.startedAt as string;

    // Pressed twice on a patchy signal: the same shift back, not a second one.
    const again = await h.http().post("/v1/driver/shift/start").set(asDriver()).send({});
    expect(again.body.id).toBe(started.body.id);
    expect(again.body.startedAt).toBe(firstStart);

    const ended = await h.http().post("/v1/driver/shift/end").set(asDriver()).send({});
    expect(ended.body.status).toBe("closed");
    expect(ended.body.endedAt).toBeTruthy();
    expect(ended.body.endOdometerKm).toBeNull(); // nor to finish

    // Back out for an afternoon run. One shift with a gap in it, so the morning's start time
    // stands and the end time stops reading as though the day were over.
    const back = await h.http().post("/v1/driver/shift/start").set(asDriver()).send({});
    expect(back.body.status).toBe("open");
    expect(back.body.startedAt).toBe(firstStart);
    expect(back.body.endedAt).toBeNull();
  });

  it("records the day's mileage without it ever gating the shift", async () => {
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY })
      .expect(201);

    // A reading logged before clocking on, which is allowed and changes nothing about whether
    // the driver is on shift.
    const early = await h
      .http()
      .post("/v1/driver/odometer")
      .set(asDriver())
      .send({ odometerKm: 90_000 });
    expect(early.body.startOdometerKm).toBe(90_000);
    expect(early.body.status).toBe("scheduled");

    const started = await h.http().post("/v1/driver/shift/start").set(asDriver()).send({});
    expect(started.body.status).toBe("open");
    expect(started.body.startOdometerKm).toBe(90_000); // kept, not overwritten by the press
  });

  it("lets a driver nobody rostered go online, and rosters them by doing so", async () => {
    // This used to answer null and tell the driver to ask dispatch. But the engine was already
    // handing that driver work — the main driver is auto-assigned every booking whether or not a
    // roster row exists — and a driver who could not clock on was a driver whose van never
    // appeared on the live map. Going online is the driver's own fact, as in any ride-hailing
    // app, and the row it creates is audited as theirs.
    const res = await h.http().post("/v1/driver/shift/start").set(asDriver()).send({});
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("open");
    expect(res.body.date).toBe(TODAY);
    expect(res.body.startedAt).toBeTruthy();

    const day = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    expect(day.shift?.status).toBe("open");

    // The board knows: the position they report is on shift.
    await h
      .http()
      .post("/v1/driver/location")
      .set(asDriver())
      .send({ pings: [{ location: MENLYN, recordedAt: new Date().toISOString() }] })
      .expect(202);
    const positions = await h.http().get("/v1/admin/fleet/positions").set(asDispatcher());
    expect(positions.body[0]).toMatchObject({ driverId: driver.id, onShift: true });
  });

  it("keeps a parcel on the driver's screen when it is out for delivery or on hold", async () => {
    // The day query used to list its statuses by hand and stopped at `in_transit`, so a parcel
    // vanished from the driver's list at the exact moment they marked it out for delivery — the
    // one status that starts the recipient's live map took the job off the driver's.
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY });
    const b = await book("on_demand");
    expect(await h.dispatcher.tick()).toBeGreaterThan(0);
    await h
      .http()
      .post("/v1/driver/collect")
      .set(asDriver())
      .send({ bookingId: b.id, location: MENLYN })
      .expect(201);

    const shipmentId = b.shipments[0]!.id;
    for (const status of ["out_for_delivery", "on_hold", "out_for_delivery"] as const) {
      await h
        .http()
        .post("/v1/driver/status")
        .set(asDriver())
        .send({ shipmentId, status, note: status === "on_hold" ? "Gate locked" : null })
        .expect(201);
      const day = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
      const drop = day.stops.find((s) => s.shipmentId === shipmentId);
      expect(drop, `drop visible while ${status}`).toBeDefined();
      expect(drop!.status).toBe(status);
      expect(drop!.done).toBe(false);
      expect(day.progress.all.outstanding).toBe(1);
    }

    // Setting the status it already has is a retry, not a refusal.
    const again = await h
      .http()
      .post("/v1/driver/status")
      .set(asDriver())
      .send({ shipmentId, status: "out_for_delivery" });
    expect(again.status).toBe(201);
    expect(again.body.status).toBe("out_for_delivery");
  });

  it("holds later days under 'upcoming' and keeps overdue work on today", async () => {
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: SLOT.date });
    const future = await book("standard"); // slot is tomorrow
    const now = await book("on_demand"); // today
    await h.dispatcher.tick();
    // The standard booking needs a shift on its date to auto-assign; the on-demand one needs one
    // today. Assign that one by hand so both are this driver's.
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${now.shipments[0]!.id}/assign`)
      .set(asDispatcher())
      .send({ driverId: driver.id })
      .expect(201);

    const day = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
    const todays = day.stops.map((s) => s.waybill).filter(Boolean);
    const later = day.upcoming.map((s) => s.waybill).filter(Boolean);
    expect(todays).toContain(now.shipments[0]!.waybill);
    expect(todays).not.toContain(future.shipments[0]!.waybill);
    expect(later).toContain(future.shipments[0]!.waybill);
    // Tomorrow's collection is tomorrow's too; today's progress counts only today's stops.
    expect(day.upcoming.filter((s) => s.kind === "collection")).toHaveLength(1);
    expect(day.progress.all.total).toBe(2);

    // Roll the clock past the slot: the same work is now overdue, and overdue is today's.
    h.app.get(Clock).now = () => new Date("2026-09-25T07:00:00Z");
    try {
      const later2 = (await h.http().get("/v1/driver/day").set(asDriver())).body as DriverDay;
      expect(later2.upcoming).toHaveLength(0);
      expect(later2.stops.map((s) => s.waybill)).toContain(future.shipments[0]!.waybill);
    } finally {
      h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    }
  });

  it("answers a retried delivery with the proof it already holds, and keeps every photo", async () => {
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY });
    const b = await book("on_demand");
    expect(await h.dispatcher.tick()).toBeGreaterThan(0);
    await h
      .http()
      .post("/v1/driver/collect")
      .set(asDriver())
      .send({ bookingId: b.id, location: MENLYN })
      .expect(201);
    // Collected twice: the phone retried. The same parcels come back, not a refusal.
    const twice = await h
      .http()
      .post("/v1/driver/collect")
      .set(asDriver())
      .send({ bookingId: b.id, location: MENLYN });
    expect(twice.status).toBe(201);
    expect(twice.body).toHaveLength(1);
    expect(twice.body[0].status).toBe("collected");

    const shipmentId = b.shipments[0]!.id;
    const body = {
      shipmentId,
      receivedBy: "Jane",
      photoDataUrl: PNG,
      photoDataUrls: [
        PNG,
        PNG.replace(
          "AAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          "AAAAC0lEQVR42mNk+P8fAAIBAQBhUK4GAAAAAElFTkSuQmCC",
        ),
      ],
      location: CENTURION,
      attemptId: "phone-attempt-1",
    };
    const first = await h.http().post("/v1/driver/deliver").set(asDriver()).send(body);
    expect(first.status).toBe(201);
    expect(first.body.shipment.status).toBe("delivered");
    // Two distinct photos, the exact repeat of the first dropped.
    expect(first.body.pod.photoCount).toBe(2);
    expect(first.body.pod.hasPhoto).toBe(true);

    const second = await h.http().post("/v1/driver/deliver").set(asDriver()).send(body);
    expect(second.status).toBe(201);
    expect(second.body.pod.capturedAt).toBe(first.body.pod.capturedAt);
    expect(
      await h.db.db.$count(shipmentEventsTable, eq(shipmentEventsTable.status, "delivered")),
    ).toBe(1);

    const files = (
      await h
        .http()
        .get(`/v1/admin/dispatch/shipments/${shipmentId}/settlement`)
        .set(asDispatcher())
    ).body.files;
    expect(files.photoFileIds).toHaveLength(2);
    expect(files.photoFileId).toBe(files.photoFileIds[0]);
  });

  it("remembers the driver's phone and lets sign-out forget it", async () => {
    const token = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
    const reg = await h
      .http()
      .post("/v1/driver/device")
      .set(asDriver())
      .send({ expoPushToken: token, platform: "android", appVersion: "0.1.0" });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ driverId: driver.id, platform: "android", disabledAt: null });

    // Registered again on the next launch: the same row, refreshed, not a second one.
    const again = await h
      .http()
      .post("/v1/driver/device")
      .set(asDriver())
      .send({ expoPushToken: token, platform: "android", appVersion: "0.1.1" });
    expect(again.body.id).toBe(reg.body.id);
    expect(again.body.appVersion).toBe("0.1.1");

    await h
      .http()
      .delete("/v1/driver/device")
      .set(asDriver())
      .send({ expoPushToken: token })
      .expect(204);
    expect(await h.db.db.$count(driverDevicesTable)).toBe(0);
  });

  describe("what a failed delivery costs the customer", () => {
    type Reason = "recipient_unavailable" | "wrong_address" | "refused" | "damaged" | "other";

    /** A booking in the driver's hands, its money moved at booking first or not. */
    async function inTheVan(opts: { presettled: boolean; drops?: number }): Promise<Booking> {
      const b = await book("on_demand", opts.drops ?? 1);
      // The worker moves the money on `booking.confirmed`. Without a tick it has not run yet.
      if (opts.presettled) expect(await h.dispatcher.tick()).toBeGreaterThan(0);
      for (const s of b.shipments)
        await h
          .http()
          .post(`/v1/admin/dispatch/shipments/${s.id}/assign`)
          .set(asDispatcher())
          .send({ driverId: driver.id })
          .expect(201);
      await h
        .http()
        .post("/v1/driver/collect")
        .set(asDriver())
        .send({ bookingId: b.id })
        .expect(201);
      return b;
    }

    const fail = (shipmentId: string, reason: Reason) =>
      h.http().post("/v1/driver/fail").set(asDriver()).send({ shipmentId, reason });
    const walletNow = async () =>
      (await h.http().get("/v1/account/wallet").set(asOwner())).body as WalletSummary;
    const settlementRow = async (shipmentId: string) =>
      (await h.db.db.query.settlements.findFirst({
        where: eq(settlementsTable.shipmentId, shipmentId),
      }))!;
    const journalCount = () => h.db.db.$count(journalsTable);

    /** The books sum to zero, and what they say we owe the customer is what the wallet shows. */
    async function expectBooksToAgree() {
      expect((await ledger.trialBalance()).totalCents).toBe(0);
      const owed = -(await ledger.balance("CUSTOMER_PREPAID_LIABILITY", "account", accountId));
      expect(owed).toBe((await walletNow()).balanceCents);
      expect((await wallet.verify(accountId)).ok).toBe(true);
    }

    const POLICY: [Reason, "charge" | "refund" | "review"][] = [
      ["recipient_unavailable", "charge"],
      ["wrong_address", "charge"],
      ["refused", "charge"],
      ["damaged", "refund"],
      ["other", "review"],
    ];

    for (const presettled of [true, false]) {
      describe(presettled ? "charged at booking" : "failed before the worker charged it", () => {
        it.each(POLICY)("%s: %s, once, however often the phone asks", async (reason, verdict) => {
          const b = await inTheVan({ presettled });
          const id = b.shipments[0]!.id;
          expect((await walletNow()).balanceCents).toBe(500_000 - (presettled ? b.totalCents : 0));

          expect((await fail(id, reason)).body.status).toBe("failed");

          const refunded = verdict === "refund";
          const row = await settlementRow(id);
          expect(row.rulesSnapshot).toMatchObject({ failureReason: reason, verdict });
          expect(row.outcome).toBe("failed");
          expect(row.revenueCents).toBe(refunded ? 0 : b.breakdown.subtotalCents);
          expect(row.vatCents).toBe(refunded ? 0 : b.breakdown.vatCents);

          const after = await walletNow();
          expect(after.balanceCents).toBe(refunded ? 500_000 : 500_000 - b.totalCents);
          expect(after.heldCents).toBe(0);
          expect(await ledger.balance("REVENUE", "company", null)).toBeCloseTo(
            refunded ? 0 : -b.breakdown.subtotalCents,
          );
          expect(await ledger.balance("ADJUSTMENTS", "company", null)).toBe(500_000);

          // The trip was driven either way, so the driver is paid for it either way.
          expect(row.driverEarningCents).toBe(
            Math.round(((b.breakdown.subtotalCents - row.fuelCostCents) * 3_000) / 10_000),
          );
          expect(row.driverEarningCents).toBeGreaterThan(0);
          expect(await ledger.balance("DRIVER_EARNINGS_PAYABLE", "driver", driver.id)).toBe(
            -row.driverEarningCents,
          );
          expect(await ledger.balance("FUEL_PAYABLE", "driver", driver.id)).toBe(
            -row.fuelCostCents,
          );
          await expectBooksToAgree();

          const journalsBefore = await journalCount();
          const entriesBefore = await h.db.db.$count(walletEntries);
          const retry = await fail(id, reason);
          expect(retry.status).toBe(201);
          expect(retry.body.status).toBe("failed");
          expect(await journalCount()).toBe(journalsBefore);
          expect(await h.db.db.$count(walletEntries)).toBe(entriesBefore);

          // Nor does the worker, catching up afterwards, charge or refund it again.
          await h.dispatcher.tick();
          const cashback = (
            await h.db.db.select().from(walletEntries).where(eq(walletEntries.kind, "cashback"))
          ).reduce((n, e) => n + e.amountCents, 0);
          expect((await walletNow()).balanceCents).toBe(after.balanceCents + cashback);
          await expectBooksToAgree();
        });
      });
    }

    it("refunds only the damaged drop of a two-drop booking", async () => {
      for (const presettled of [true, false]) {
        const before = (await walletNow()).balanceCents;
        const b = await inTheVan({ presettled, drops: 2 });
        await fail(b.shipments[0]!.id, "damaged").expect(201);
        await fail(b.shipments[1]!.id, "refused").expect(201);
        const kept = await settlementRow(b.shipments[1]!.id);
        expect((await settlementRow(b.shipments[0]!.id)).revenueCents).toBe(0);
        const w = await walletNow();
        expect(w.balanceCents).toBe(before - kept.revenueCents - kept.vatCents);
        expect(w.heldCents).toBe(0);
        await expectBooksToAgree();
      }
    });

    it("shows the refund as a refund, audits it, and tells the customer", async () => {
      const b = await inTheVan({ presettled: true });
      await fail(b.shipments[0]!.id, "damaged").expect(201);
      const [entry] = await h.db.db
        .select()
        .from(walletEntries)
        .where(eq(walletEntries.kind, "refund"));
      expect(entry).toMatchObject({
        amountCents: b.totalCents,
        reference: b.shipments[0]!.waybill,
      });
      expect(await h.db.db.$count(auditLog, eq(auditLog.action, "wallet.refund"))).toBe(1);
      expect(
        await h.db.db.$count(
          outboxMessages,
          eq(outboxMessages.dedupeKey, `wallet:refund:${entry!.id}`),
        ),
      ).toBe(1);
    });

    it("takes the refund back with everything else when the failure cannot be saved", async () => {
      const b = await inTheVan({ presettled: true });
      const id = b.shipments[0]!.id;
      const outbox = h.app.get(OutboxService);
      const emit = outbox.emit.bind(outbox);
      const spy = vi
        .spyOn(outbox, "emit")
        .mockImplementation(((...args: Parameters<typeof emit>) =>
          args[1] === "settlement.trued_up"
            ? Promise.reject(new Error("the database went away"))
            : emit(...args)) as typeof outbox.emit);
      try {
        expect((await fail(id, "damaged")).status).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect((await walletNow()).balanceCents).toBe(500_000 - b.totalCents);
      await expectBooksToAgree();

      await fail(id, "damaged").expect(201);
      expect((await walletNow()).balanceCents).toBe(500_000);
      await expectBooksToAgree();
    });

    it("holds a failure the office records for review, whatever the note says", async () => {
      const b = await inTheVan({ presettled: true });
      const id = b.shipments[0]!.id;
      await h
        .http()
        .post(`/v1/admin/dispatch/shipments/${id}/status`)
        .set(asDispatcher())
        .send({ status: "failed", note: "damaged" })
        .expect(201);
      expect((await settlementRow(id)).rulesSnapshot).toMatchObject({
        failureReason: null,
        verdict: "review",
      });
      expect((await walletNow()).balanceCents).toBe(500_000 - b.totalCents);
      await expectBooksToAgree();
    });
  });

  it("a failed attempt settles (chargeable by rule), the drop can be reassigned, and files are served to staff", async () => {
    const b = await book("on_demand");
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: driver.id, date: TODAY });
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/auto-assign`)
      .set(asDispatcher());
    await h.http().post("/v1/driver/collect").set(asDriver()).send({ bookingId: b.id });
    const failed = await h.http().post("/v1/driver/fail").set(asDriver()).send({
      shipmentId: b.shipments[0]!.id,
      reason: "recipient_unavailable",
      note: "no answer",
      photoDataUrl: PNG,
    });
    expect(failed.status).toBe(201);
    expect(failed.body.status).toBe("failed");
    const st = (
      await h
        .http()
        .get(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/settlement`)
        .set(asDispatcher())
    ).body;
    expect(st.settlement.revenueCents).toBe(b.breakdown.subtotalCents);
    expect((await h.http().get("/v1/account/wallet").set(asOwner())).body.heldCents).toBe(0);

    // dispatcher can send it out again with another driver
    const d2 = (
      await h
        .http()
        .post("/v1/admin/fleet/drivers")
        .set(asDispatcher())
        .send({ email: "thabo@delicatecourier.local", fullName: "Thabo M", phone: "0830000000" })
    ).body as Driver;
    await h
      .http()
      .post("/v1/admin/fleet/shifts")
      .set(asDispatcher())
      .send({ driverId: d2.id, date: TODAY });
    const re = await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${b.shipments[0]!.id}/assign`)
      .set(asDispatcher())
      .send({ driverId: d2.id });
    expect(re.status).toBe(201);

    // customer cannot read evidence files; staff can
    const fileId = (await h.db.db.query.files.findFirst())!.id;
    expect((await h.http().get(`/v1/admin/files/${fileId}`).set(asOwner())).status).toBe(403);
    const file = await h.http().get(`/v1/admin/files/${fileId}`).set(asDispatcher());
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
  });
});
