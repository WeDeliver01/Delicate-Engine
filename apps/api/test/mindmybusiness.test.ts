import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { accounts, outboxMessages, users } from "@delicate/db";
import type { Booking, CatalogResponse, Invoice, Quote } from "@delicate/contracts";
import { createHarness, USERS, type Harness } from "./harness.js";
import { ENV, loadEnv, type Env } from "../src/config/env.js";
import { Clock } from "../src/infra/clock.js";
import { SettingsService } from "../src/infra/settings.service.js";
import { SettlementService } from "../src/modules/dispatch/settlement.service.js";
import { WalletService } from "../src/modules/wallet/wallet.service.js";
import {
  rand,
  sast,
  toPushOrder,
  type BookingFacts,
  type PushOrder,
} from "../src/modules/mindmybusiness/order-mapping.js";

const URL_ = "https://books.test/api/v1/businesses/b/stores/s/ingest/orders";
const KEY = "mmb_test_key";

describe("a booking as a MindMyBusiness order", () => {
  const facts = (over: Partial<BookingFacts> = {}): BookingFacts => ({
    bookingId: "b1",
    reference: "BK-1",
    createdAt: new Date("2026-11-30T22:30:00Z"),
    cancelled: false,
    billingMode: "prepaid",
    totalCents: 115_000,
    vatCents: 15_000,
    charged: true,
    invoicePaid: false,
    netCents: 115_000,
    netVatCents: 15_000,
    serviceLevelCode: "on_demand",
    serviceLevelName: "On demand",
    drops: 2,
    customer: { name: "Honey Bee", email: null },
    ...over,
  });
  const order = (over: Partial<BookingFacts> = {}) =>
    toPushOrder(facts(over), new Date("2026-12-01T08:00:00Z"));

  it("sends rand, VAT included, and the local date", () => {
    expect(order()).toEqual({
      id: "b1",
      number: "BK-1",
      // 22:30 UTC on 30 November is already December here, and that is the month it belongs to.
      created_at: "2026-12-01T00:30:00+02:00",
      updated_at: "2026-12-01T10:00:00+02:00",
      status: "paid",
      currency: "ZAR",
      total: "1150.00",
      tax: "150.00",
      shipping: "0.00",
      refunded: "0.00",
      customer: { name: "Honey Bee" },
      items: [
        {
          name: "On demand delivery (2 drops)",
          sku: "on_demand",
          quantity: 1,
          unit_price: "1150.00",
          total: "1150.00",
        },
      ],
    });
    expect([rand(5), rand(100), rand(-1_234)]).toEqual(["0.05", "1.00", "-12.34"]);
    expect(sast(new Date("2026-06-30T23:00:00Z"))).toBe("2026-07-01T01:00:00+02:00");
  });

  it("follows the money on a prepaid account", () => {
    expect(order({ charged: false, netCents: null }).status).toBe("pending");
    expect(order({ charged: false, cancelled: true }).status).toBe("cancelled");
    expect(order({ cancelled: true })).toMatchObject({ status: "refunded", refunded: "1150.00" });
    expect(order({ netCents: 57_500 })).toMatchObject({
      status: "partially_refunded",
      total: "1150.00",
      refunded: "575.00",
    });
    expect(order({ netCents: 0 }).status).toBe("refunded");
    expect(order({ totalCents: 0, netCents: 0, charged: false }).status).toBe("paid");
    // Refunded before it was ever charged: the hold was let go, so there is nothing to collect.
    expect(order({ charged: false, netCents: 0 })).toMatchObject({
      status: "cancelled",
      refunded: "0.00",
    });
  });

  it("does not call a monthly account paid until its invoice is", () => {
    const postpaid = { billingMode: "postpaid" } as const;
    expect(order(postpaid).status).toBe("pending");
    expect(order({ ...postpaid, invoicePaid: true }).status).toBe("paid");
    expect(order({ ...postpaid, cancelled: true }).status).toBe("cancelled");
    // Nothing was paid for a waived drop, so it comes off the bill instead of being refunded.
    expect(order({ ...postpaid, netCents: 57_500, netVatCents: 7_500 })).toMatchObject({
      status: "pending",
      total: "575.00",
      tax: "75.00",
      refunded: "0.00",
    });
    expect(order({ ...postpaid, netCents: 0 }).status).toBe("cancelled");
  });

  it("refuses an address that would send the key in the clear", () => {
    const base = { ...process.env, MMB_PUSH_KEY: KEY };
    expect(() => loadEnv({ ...base, MMB_ORDERS_URL: "http://books.test/orders" })).toThrow(
      /MMB_ORDERS_URL/,
    );
  });
});

describe("sending bookings to MindMyBusiness", () => {
  let h: Harness;
  let env: Env;
  let wallet: WalletService;
  let settings: SettingsService;
  let owner: string;
  let staff: string;
  let accountId: string;
  let cakeId: string;
  let sent: { auth: string | null; orders: PushOrder[] }[];
  let reply: (orders: PushOrder[]) => Response;

  const accepted = (orders: PushOrder[]) =>
    Response.json({
      received: orders.length,
      saved: orders.length,
      new: orders.length,
      changed: 0,
      entries_posted: 0,
      problems: [],
    });

  beforeAll(async () => {
    h = await createHarness();
    env = h.app.get<Env>(ENV);
    wallet = h.app.get(WalletService);
    settings = h.app.get(SettingsService);
    h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    owner = await h.tokenFor(USERS.alice);
    staff = await h.tokenFor(USERS.admin);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await settings.set("company.vat_registered", false);
    await h.db.db.insert(users).values({ ...USERS.admin, platformRole: "super_admin" });
    accountId = (
      await h
        .http()
        .post("/v1/accounts")
        .set("Authorization", `Bearer ${owner}`)
        .send({ name: "Honey Bee", type: "business", organization: { name: "Honey Bee Bakers" } })
    ).body.id;
    await wallet.adjust(accountId, 1_000_000, "test funds");
    cakeId = ((await h.http().get("/v1/public/catalog")).body as CatalogResponse).packageTypes.find(
      (p) => p.code === "cake_single",
    )!.id;

    env.MMB_ORDERS_URL = URL_;
    env.MMB_PUSH_KEY = KEY;
    sent = [];
    reply = accepted;
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== URL_) return real(input, init);
      const { orders } = JSON.parse(String(init!.body)) as { orders: PushOrder[] };
      sent.push({ auth: new Headers(init!.headers).get("authorization"), orders });
      return reply(orders);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete env.MMB_ORDERS_URL;
    delete env.MMB_PUSH_KEY;
  });

  const asOwner = () => ({ Authorization: `Bearer ${owner}`, "X-Account-Id": accountId });
  const asStaff = () => ({ Authorization: `Bearer ${staff}` });
  const drain = async () => {
    while ((await h.dispatcher.tick()) > 0);
  };
  const last = () => sent.at(-1)!.orders[0]!;

  async function book(): Promise<Booking> {
    const addr = (formatted: string, lat: number, lng: number) => ({
      formatted,
      line1: null,
      suburb: "Centurion",
      city: "Pretoria",
      postalCode: null,
      country: "ZA",
      location: { lat, lng },
      placeId: null,
    });
    const q = (
      await h
        .http()
        .post("/v1/account/quotes")
        .set(asOwner())
        .send({
          serviceLevelCode: "on_demand",
          collection: {
            address: addr("Honey Bee, Menlyn", -25.7826, 28.2755),
            contact: { name: "Baker", phone: "0821111111", email: null },
            instructions: null,
          },
          drops: [
            {
              address: addr("1 Oak St, Centurion", -25.8603, 28.1894),
              recipient: { name: "Jane Private", phone: "0821234567", email: null },
              instructions: null,
              parcels: [
                { packageTypeId: cakeId, quantity: 1, weightKg: null, description: "Cake" },
              ],
            },
          ],
          options: {},
        })
        .expect(201)
    ).body as Quote;
    return (
      await h.http().post("/v1/account/bookings").set(asOwner()).send({ quoteId: q.id }).expect(201)
    ).body as Booking;
  }

  it("sends a booking as a paid order, then as refunded when it is cancelled", async () => {
    const b = await book();
    await drain();

    expect(sent[0]!.auth).toBe(`Bearer ${KEY}`);
    // The very first push already says paid: our handler ran after the one that takes the money.
    expect(sent[0]!.orders[0]!.status).toBe("paid");
    expect(last()).toMatchObject({
      id: b.id,
      number: b.reference,
      status: "paid",
      total: rand(b.totalCents),
      tax: "0.00",
      customer: { name: "Honey Bee", email: USERS.alice.email },
    });
    expect(JSON.stringify(sent)).not.toContain("Jane Private");

    await h
      .http()
      .post(`/v1/account/bookings/${b.id}/cancel`)
      .set(asOwner())
      .send({ reason: "changed my mind" })
      .expect(201);
    await drain();
    expect(last()).toMatchObject({
      id: b.id,
      status: "refunded",
      refunded: rand(b.totalCents),
    });
  });

  it("cancels the order when its only drop is damaged before the booking was charged", async () => {
    const vehicle = await h.http().post("/v1/admin/fleet/vehicles").set(asStaff()).send({
      registration: "DC 09 GP",
      make: "Toyota",
      model: "Quantum",
      fuelType: "petrol",
      litresPer100Km: 11,
    });
    const driverUser = { id: "10000000-0000-4000-8000-000000000031", email: "mmb@test.local" };
    const driver = (
      await h
        .http()
        .post("/v1/admin/fleet/drivers")
        .set(asStaff())
        .send({
          email: driverUser.email,
          fullName: "Zanele Khumalo",
          phone: "0831112222",
          vehicleId: vehicle.body.id,
        })
        .expect(201)
    ).body as { id: string };
    const asDriver = { Authorization: `Bearer ${await h.tokenFor(driverUser)}` };

    // Before the worker has run: the booking is reserved, not yet charged.
    const b = await book();
    const shipmentId = b.shipments[0]!.id;
    await h
      .http()
      .post(`/v1/admin/dispatch/shipments/${shipmentId}/assign`)
      .set(asStaff())
      .send({ driverId: driver.id })
      .expect(201);
    await h.http().post("/v1/driver/collect").set(asDriver).send({ bookingId: b.id }).expect(201);
    await h
      .http()
      .post("/v1/driver/fail")
      .set(asDriver)
      .send({ shipmentId, reason: "damaged" })
      .expect(201);
    await drain();

    expect(last()).toMatchObject({ id: b.id, status: "cancelled", refunded: "0.00" });
    expect((await wallet.summary(accountId)).balanceCents).toBe(1_000_000);
  });

  it("marks a monthly account's order paid when its invoice is paid", async () => {
    await h.db.db
      .update(accounts)
      .set({ billingMode: "postpaid" })
      .where(eq(accounts.id, accountId));
    const b = await book();
    await drain();
    expect(last().status).toBe("pending");

    await h.db.transaction((tx) =>
      h.app.get(SettlementService, { strict: false }).settle(tx, {
        shipmentId: b.shipments[0]!.id,
        driverId: null,
        shiftId: null,
        actualKm: 15,
        plannedKm: 15,
        outcome: "delivered",
      }),
    );
    const [inv] = (
      await h
        .http()
        .post("/v1/admin/billing/monthly-runs")
        .set(asStaff())
        .send({ period: "2026-09" })
        .expect(201)
    ).body as Invoice[];
    const pay = (amountCents: number, reference: string) =>
      h
        .http()
        .post(`/v1/admin/billing/invoices/${inv!.id}/payments`)
        .set(asStaff())
        .send({ amountCents, reference })
        .expect(201);

    await pay(1_000, "EFT-1");
    await drain();
    expect(last().status).toBe("pending");

    await pay(inv!.totalCents - 1_000, "EFT-2");
    await drain();
    expect(last()).toMatchObject({ id: b.id, status: "paid", total: rand(b.totalCents) });
  });

  it.each([
    [
      "a refused order inside a 200",
      (o: PushOrder[]) =>
        Response.json({
          received: 1,
          saved: 0,
          new: 0,
          changed: 0,
          entries_posted: 0,
          problems: [{ id: o[0]!.id, index: 0, message: "period is closed" }],
        }),
      /period is closed/,
    ],
    [
      "a rejected key",
      () => Response.json({ error: { code: "x", message: "bad key" } }, { status: 401 }),
      /HTTP 401: bad key/,
    ],
  ])("retries after %s, without holding up the booking", async (_name, bad, error) => {
    reply = bad;
    const b = await book();
    await drain();
    const row = async () =>
      (
        await h.db.db
          .select()
          .from(outboxMessages)
          .where(eq(outboxMessages.dedupeKey, `booking:${b.id}:confirmed`))
      )[0]!;
    const failed = await row();
    expect(failed.status).toBe("failed");
    expect(failed.lastError).toMatch(error);
    expect(failed.lastError).not.toContain(KEY);
    // Our own side went ahead regardless.
    expect((await wallet.summary(accountId)).balanceCents).toBe(1_000_000 - b.totalCents);

    reply = accepted;
    await h.db.db.update(outboxMessages).set({ nextAttemptAt: new Date(0) });
    await drain();
    expect((await row()).status).toBe("delivered");
    expect(last()).toMatchObject({ id: b.id, status: "paid" });
    // The retry ran everyone's handlers again; the customer was still charged once.
    expect((await wallet.summary(accountId)).balanceCents).toBe(1_000_000 - b.totalCents);
  });

  it("sends nothing until both settings are there", async () => {
    delete env.MMB_PUSH_KEY;
    await book();
    await drain();
    expect(sent).toHaveLength(0);
  });
});
