import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreateTopUpResponse, FinanceOverview } from "@delicate/contracts";
import { users } from "@delicate/db";
import { createHarness, USERS, type Harness } from "./harness.js";
import { Clock } from "../src/infra/clock.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";

/**
 * The finance overview reports what the ledger says and nothing it does not.
 *
 * The check that matters most: a customer's top-up raises cash and the wallet liability by the
 * same amount, so it shows as money held, never as money earned or money free to spend.
 */
describe("finance overview", () => {
  let h: Harness;
  let owner: string;
  let finance: string;
  let dispatcher: string;
  let accountId: string;

  beforeAll(async () => {
    process.env["EFT_BANK_NAME"] = "Test Bank";
    process.env["EFT_ACCOUNT_NUMBER"] = "1234567890";
    process.env["EFT_BRANCH_CODE"] = "250655";
    h = await createHarness();
    h.app.get(Clock).now = () => new Date("2026-09-23T07:00:00Z");
    owner = await h.tokenFor(USERS.alice);
    finance = await h.tokenFor(USERS.bob);
    dispatcher = await h.tokenFor(USERS.carol);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await h.db.db.insert(users).values([
      { ...USERS.bob, platformRole: "finance" },
      { ...USERS.carol, platformRole: "dispatcher" },
    ]);
    accountId = (
      await h
        .http()
        .post("/v1/accounts")
        .set("Authorization", `Bearer ${owner}`)
        .send({ name: "Honey Bee", type: "business", organization: { name: "Honey Bee Bakers" } })
    ).body.id;
  });

  const asFinance = () => ({ Authorization: `Bearer ${finance}` });
  const overview = async () =>
    (await h.http().get("/v1/admin/finance/overview").set(asFinance())).body as FinanceOverview;

  async function confirmedTopUp(amountCents: number) {
    const created = await h
      .http()
      .post("/v1/account/wallet/top-ups")
      .set({ Authorization: `Bearer ${owner}`, "X-Account-Id": accountId })
      .send({ provider: "manual_eft", amountCents });
    const id = (created.body as CreateTopUpResponse).topUp.id;
    const res = await h
      .http()
      .post(`/v1/admin/top-ups/${id}/confirm`)
      .set(asFinance())
      .send({ bankReference: "EFT-1" });
    expect(res.status).toBeLessThan(300);
  }

  it("shows a top-up as cash held for the customer, not as revenue or free cash", async () => {
    await confirmedTopUp(50_000);
    const o = await overview();
    expect(o.cash.totalCents).toBe(50_000);
    expect(o.customerMoney.walletBalancesCents).toBe(50_000);
    expect(o.earned.revenueCents).toBe(0);
    expect(o.freeCashCents).toBe(0);
  });

  it("counts this month's settled revenue and costs, and what is owed out", async () => {
    await confirmedTopUp(50_000);
    const ledger = h.app.get(LedgerService);
    const settle = (key: string, at: string, revenue: number) =>
      h.db.transaction((tx) =>
        ledger.post(tx, {
          kind: "settlement",
          description: "Test settlement",
          idempotencyKey: key,
          occurredAt: new Date(at),
          lines: [
            {
              account: "CUSTOMER_PREPAID_LIABILITY",
              ownerType: "account",
              ownerId: accountId,
              amountCents: revenue + 1_500,
              memo: null,
            },
            {
              account: "REVENUE",
              ownerType: "company",
              ownerId: null,
              amountCents: -revenue,
              memo: null,
            },
            {
              account: "VAT_OUTPUT",
              ownerType: "company",
              ownerId: null,
              amountCents: -1_500,
              memo: null,
            },
            {
              account: "FUEL_EXPENSE",
              ownerType: "company",
              ownerId: null,
              amountCents: 2_000,
              memo: null,
            },
            {
              account: "FUEL_PAYABLE",
              ownerType: "company",
              ownerId: null,
              amountCents: -2_000,
              memo: null,
            },
          ],
        }),
      );
    await settle("fin-test-1", "2026-09-10T10:00:00Z", 10_000);
    await settle("fin-test-2", "2026-08-30T10:00:00Z", 7_000);

    const o = await overview();
    expect(o.period).toBe("2026-09");
    expect(o.earned.revenueCents).toBe(10_000);
    expect(o.earned.previousRevenueCents).toBe(7_000);
    expect(o.earned.deliveryCostsCents).toBe(2_000);
    expect(o.earned.marginCents).toBe(8_000);
    // Both settlements spent wallet money: 50 000 less 11 500 and 8 500.
    expect(o.customerMoney.walletBalancesCents).toBe(30_000);
    expect(o.owed).toMatchObject({ vatCents: 3_000, fuelCardsCents: 4_000, totalCents: 7_000 });
    expect(o.freeCashCents).toBe(50_000 - 30_000 - 7_000);
  });

  it("is for finance and super admins only", async () => {
    const res = await h
      .http()
      .get("/v1/admin/finance/overview")
      .set({ Authorization: `Bearer ${dispatcher}` });
    expect(res.status).toBe(403);
  });
});
