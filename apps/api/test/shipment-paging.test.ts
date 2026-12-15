import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Booking, CatalogResponse, Quote } from "@delicate/contracts";
import { users } from "@delicate/db";
import { createHarness, USERS, type Harness } from "./harness.js";
import { WalletService } from "../src/modules/wallet/wallet.service.js";
import { Clock } from "../src/infra/clock.js";

/**
 * Paging through the shipment list.
 *
 * The drops of one booking are written in one transaction, so they share a creation time and a
 * slot. A cursor that says "older than this row" cannot get past a tie like that, and one that
 * assumes newest-first cannot follow a list sorted by scheduled date. Walk every ordering one
 * row at a time and every shipment must come out exactly once.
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

describe("shipment list paging", () => {
  let h: Harness;
  let owner: string;
  let staff: string;
  let accountId: string;
  let cakeId: string;

  beforeAll(async () => {
    h = await createHarness();
    h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    owner = await h.tokenFor(USERS.alice);
    staff = await h.tokenFor(USERS.admin);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await h.db.db.insert(users).values({ ...USERS.admin, platformRole: "super_admin" });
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

  async function walk(path: string, sort: string, headers: Record<string, string>) {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard++) {
      const url: string = `${path}?limit=1&sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await h.http().get(url).set(headers);
      expect(res.status).toBe(200);
      const body = res.body as { items: { id: string }[]; nextCursor: string | null };
      seen.push(...body.items.map((i) => i.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    return seen;
  }

  it("returns every shipment exactly once, whichever way the list is sorted", async () => {
    const first = await book(3);
    const second = await book(2);
    const all = [...first.shipments, ...second.shipments].map((s) => s.id).sort();
    expect(all).toHaveLength(5);

    for (const sort of ["newest", "oldest", "slot_asc", "slot_desc"]) {
      const admin = await walk("/v1/admin/shipment-search", sort, asStaff());
      expect([...admin].sort(), `admin, ${sort}`).toEqual(all);
      const portal = await walk("/v1/account/shipment-search", sort, asOwner());
      expect([...portal].sort(), `portal, ${sort}`).toEqual(all);
    }
  });

  it("says there is no next page when the last page is full", async () => {
    await book(2);
    const res = await h.http().get("/v1/admin/shipment-search?limit=2").set(asStaff());
    expect(res.body.items).toHaveLength(2);
    expect(res.body.nextCursor).toBeNull();
  });
});
