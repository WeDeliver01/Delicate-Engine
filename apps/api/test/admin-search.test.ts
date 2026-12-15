import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AdminSearchResult, Booking, CatalogResponse, Quote } from "@delicate/contracts";
import { invoices, paymentProposals, users } from "@delicate/db";
import { createHarness, USERS, type Harness } from "./harness.js";
import { WalletService } from "../src/modules/wallet/wallet.service.js";
import { Clock } from "../src/infra/clock.js";

/**
 * The console's search box.
 *
 * One query, answered by kind. The checks are that each kind finds what its own page would,
 * and that the box is no wider a door than those pages: customers are refused, finance, who
 * cannot open the roster, gets no drivers back, and dispatch gets no money records.
 */

const MENLYN = { lat: -25.7826, lng: 28.2755 };
const CENTURION = { lat: -25.8603, lng: 28.1894 };
const addr = (formatted: string, location: { lat: number; lng: number }, suburb: string) => ({
  formatted,
  line1: "12 Oak Street",
  suburb,
  city: "Pretoria",
  postalCode: null,
  country: "ZA",
  location,
  placeId: null,
});

describe("console search", () => {
  let h: Harness;
  let owner: string;
  let staff: string;
  let finance: string;
  let accountId: string;
  let cakeId: string;

  beforeAll(async () => {
    // Manual EFT needs bank details before a top-up can be requested.
    process.env["EFT_BANK_NAME"] = "Test Bank";
    process.env["EFT_ACCOUNT_NUMBER"] = "1234567890";
    process.env["EFT_BRANCH_CODE"] = "250655";
    h = await createHarness();
    h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    owner = await h.tokenFor(USERS.alice);
    staff = await h.tokenFor(USERS.admin);
    finance = await h.tokenFor(USERS.bob);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await h.db.db.insert(users).values([
      { ...USERS.admin, platformRole: "super_admin" },
      { ...USERS.bob, platformRole: "finance" },
    ]);
    accountId = (
      await h
        .http()
        .post("/v1/accounts")
        .set("Authorization", `Bearer ${owner}`)
        .send({ name: "Honey Bee", type: "business", organization: { name: "Honey Bee Bakers" } })
    ).body.id;
    await h.app.get(WalletService).adjust(accountId, 1_000_000, "test funds");
    cakeId = ((await h.http().get("/v1/public/catalog")).body as CatalogResponse).packageTypes.find(
      (p) => p.code === "cake_single",
    )!.id;
  });

  const asOwner = () => ({ Authorization: `Bearer ${owner}`, "X-Account-Id": accountId });
  const asStaff = () => ({ Authorization: `Bearer ${staff}` });

  async function book(drops: number): Promise<Booking> {
    const q = (
      await h
        .http()
        .post("/v1/account/quotes")
        .set(asOwner())
        .send({
          serviceLevelCode: "on_demand",
          collection: {
            address: addr("Honey Bee, Menlyn", MENLYN, "Menlyn"),
            contact: { name: "Baker", phone: "0821111111", email: null },
            instructions: null,
          },
          drops: Array.from({ length: drops }, (_, i) => ({
            address: addr(`${10 + i} Oak St, Centurion`, CENTURION, "Centurion"),
            recipient: { name: `Recipient ${i + 1}`, phone: "0821234567", email: null },
            instructions: null,
            parcels: [{ packageTypeId: cakeId, quantity: 1, weightKg: null, description: "Cake" }],
          })),
          options: {},
        })
    ).body as Quote;
    const res = await h.http().post("/v1/account/bookings").set(asOwner()).send({ quoteId: q.id });
    expect(res.status).toBe(201);
    return res.body as Booking;
  }

  const search = (q: string, headers: Record<string, string>) =>
    h
      .http()
      .get(`/v1/admin/search?q=${encodeURIComponent(q)}`)
      .set(headers);

  it("finds a shipment by waybill, a booking by reference and an account by name", async () => {
    const booking = await book(2);
    const waybill = booking.shipments[0]!.waybill;

    const byWaybill = (await search(waybill, asStaff())).body as AdminSearchResult;
    expect(byWaybill.shipments.map((s) => s.waybill)).toContain(waybill);
    expect(byWaybill.shipments[0]!.accountName).toBe("Honey Bee");

    const byReference = (await search(booking.reference, asStaff())).body as AdminSearchResult;
    expect(byReference.bookings.map((b) => b.id)).toEqual([booking.id]);

    const byName = (await search("honey", asStaff())).body as AdminSearchResult;
    expect(byName.accounts.map((a) => a.id)).toContain(accountId);
  });

  it("finds drivers for dispatch but not for finance", async () => {
    const veh = await h.http().post("/v1/admin/fleet/vehicles").set(asStaff()).send({
      registration: "DC 09 GP",
      make: "Toyota",
      model: "Quantum",
      fuelType: "petrol",
      litresPer100Km: 11,
    });
    await h.http().post("/v1/admin/fleet/drivers").set(asStaff()).send({
      email: "kagiso@delicatecourier.local",
      fullName: "Kagiso Molefe",
      phone: "0843332222",
      vehicleId: veh.body.id,
      dailyStopCapacity: 10,
    });

    const admin = (await search("kagiso", asStaff())).body as AdminSearchResult;
    expect(admin.drivers).toEqual([
      expect.objectContaining({ name: "Kagiso Molefe", vehicleRegistration: "DC 09 GP" }),
    ]);
    const byPhone = (await search("084 333", asStaff())).body as AdminSearchResult;
    expect(byPhone.drivers).toHaveLength(1);

    const res = await search("kagiso", { Authorization: `Bearer ${finance}` });
    expect(res.status).toBe(200);
    expect((res.body as AdminSearchResult).drivers).toEqual([]);
  });

  it("finds invoices, top-ups and payouts by the number on them, for finance but not dispatch", async () => {
    await h.db.db.insert(users).values({ ...USERS.carol, platformRole: "dispatcher" });
    const dispatcher = await h.tokenFor(USERS.carol);
    // Fixture rows: the documents' own lifecycles are covered by the billing and payments tests.
    await h.db.db.insert(invoices).values({
      number: "INV-2609-0042",
      kind: "invoice",
      status: "issued",
      accountId,
      netCents: 12_000,
      vatCents: 0,
      totalCents: 12_000,
      supplier: {},
      billTo: {},
      idempotencyKey: "search-test-invoice",
    });
    await h.db.db.insert(paymentProposals).values({
      reference: "PAY-2609-0007",
      kind: "vendor_payment",
      amountCents: 80_000,
      method: "eft",
      period: "2026-09",
      basis: {},
      vendorName: "Fuel Co",
      externalReference: "BANK-778899",
      idempotencyKey: "search-test-payout",
    });
    const topUp = await h
      .http()
      .post("/v1/account/wallet/top-ups")
      .set(asOwner())
      .send({ provider: "manual_eft", amountCents: 50_000 });
    const topUpRef = (topUp.body as { topUp: { reference: string } }).topUp.reference;

    const asFinance = { Authorization: `Bearer ${finance}` };
    const inv = (await search("2609-0042", asFinance)).body as AdminSearchResult;
    expect(inv.invoices).toEqual([
      expect.objectContaining({
        number: "INV-2609-0042",
        accountName: "Honey Bee",
        totalCents: 12_000,
      }),
    ]);
    const pay = (await search("bank-7788", asFinance)).body as AdminSearchResult;
    expect(pay.payouts.map((x) => x.reference)).toEqual(["PAY-2609-0007"]);
    const top = (await search(topUpRef, asStaff())).body as AdminSearchResult;
    expect(top.topUps).toEqual([
      expect.objectContaining({ reference: topUpRef, accountId, amountCents: 50_000 }),
    ]);

    const asDispatch = (await search("2609", { Authorization: `Bearer ${dispatcher}` }))
      .body as AdminSearchResult;
    expect(asDispatch.invoices).toEqual([]);
    expect(asDispatch.payouts).toEqual([]);
    const dispatchTopUp = (await search(topUpRef, { Authorization: `Bearer ${dispatcher}` }))
      .body as AdminSearchResult;
    expect(dispatchTopUp.topUps).toEqual([]);
  });

  it("treats wildcards as text and refuses customers and one-letter queries", async () => {
    await book(1);
    const pct = (await search("%%", asStaff())).body as AdminSearchResult;
    expect(pct.accounts).toEqual([]);
    expect(pct.bookings).toEqual([]);
    expect(pct.shipments).toEqual([]);

    expect((await search("h", asStaff())).status).toBe(422);
    expect((await search("honey", { Authorization: `Bearer ${owner}` })).status).toBe(403);
  });
});
