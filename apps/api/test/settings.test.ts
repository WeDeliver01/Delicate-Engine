import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  allocationTransactions,
  allocationWallets,
  settings as settingsTable,
  users,
} from "@delicate/db";
import type { AllocationWallet, SettingsBundle } from "@delicate/contracts";
import { createHarness, USERS, type Harness } from "./harness.js";
import { SettingsService } from "../src/infra/settings.service.js";

describe("operator settings", () => {
  let h: Harness;
  let settings: SettingsService;
  let admin: string;
  let finance: string;
  let dispatcher: string;

  beforeAll(async () => {
    h = await createHarness();
    settings = h.app.get(SettingsService);
    admin = await h.tokenFor(USERS.admin);
    finance = await h.tokenFor(USERS.alice);
    dispatcher = await h.tokenFor(USERS.bob);
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    await h.db.db.insert(users).values([
      { ...USERS.admin, platformRole: "super_admin" },
      { ...USERS.alice, platformRole: "finance" },
      { ...USERS.bob, platformRole: "dispatcher" },
    ]);
  });

  const asAdmin = () => ({ Authorization: `Bearer ${admin}` });
  const asFinance = () => ({ Authorization: `Bearer ${finance}` });
  const asDispatcher = () => ({ Authorization: `Bearer ${dispatcher}` });

  const bundle = async (headers = asAdmin()) =>
    (await h.http().get("/v1/admin/settings").set(headers).expect(200)).body as SettingsBundle;

  it("returns every operator-owned number in one typed bundle", async () => {
    const s = await bundle();
    expect(s.company.legalName).toBe("Delicate Courier (Pty) Ltd");
    // The company is not VAT registered; the seeded rate is only what would apply if it were.
    expect(s.vat).toEqual({ registered: false, bps: 1_500 });
    expect(s.operations.timezone).toBe("Africa/Johannesburg");
    expect(s.settlement.driverShareBps).toBeGreaterThan(0);
    expect(s.slots).toBeTruthy();
  });

  it("warns that documents are not tax invoices until the VAT number is filled in, once VAT is switched on", async () => {
    await h
      .http()
      .put("/v1/admin/settings/vat")
      .set(asAdmin())
      .send({ registered: true, bps: 1_500 })
      .expect(200);
    const s = await bundle();
    // seeded profile has no VAT number
    expect(s.readiness.issuesTaxInvoices).toBe(false);
    const blocking = s.readiness.missing.filter((m) => m.severity === "blocking");
    expect(blocking.map((m) => m.field)).toContain("company.vatNumber");

    await h
      .http()
      .put("/v1/admin/settings/company-profile")
      .set(asAdmin())
      .send({ ...s.company, vatNumber: "4123456789", registrationNumber: "2019/123456/07" })
      .expect(200);

    const after = await bundle();
    expect(after.readiness.issuesTaxInvoices).toBe(true);
    expect(after.readiness.missing.filter((m) => m.severity === "blocking")).toHaveLength(0);
  });

  it("flags monthly bills that still carry the seeded placeholder amount", async () => {
    const s = await bundle();
    expect(s.readiness.obligationCount).toBe(6);
    expect(s.readiness.placeholderObligationCount).toBe(6);
    expect(s.readiness.missing.map((m) => m.field)).toContain("treasury.obligations");

    // set a real rent figure; the placeholder count drops
    await h
      .http()
      .put("/v1/admin/treasury/wallets/premises")
      .set(asAdmin())
      .send({
        name: "Premises rent",
        category: "operating_expense",
        obligation: { vendor: "Rialto Properties", monthlyAmountCents: 1_275_000, dueDay: 2 },
      })
      .expect(200);

    const after = await bundle();
    expect(after.readiness.placeholderObligationCount).toBe(5);
    const wallets = (await h.http().get("/v1/admin/treasury/wallets").set(asAdmin()))
      .body as AllocationWallet[];
    const rent = wallets.find((w) => w.slug === "premises")!;
    expect(rent.obligation).toEqual({
      vendor: "Rialto Properties",
      monthlyAmountCents: 1_275_000,
      dueDay: 2,
    });
  });

  it("adds a new monthly bill and deactivates one that no longer applies", async () => {
    await h
      .http()
      .put("/v1/admin/treasury/wallets/security")
      .set(asAdmin())
      .send({
        name: "Depot security",
        category: "operating_expense",
        priority: 7,
        obligation: { vendor: "Fidelity", monthlyAmountCents: 185_000, dueDay: 5 },
      })
      .expect(200);

    let wallets = (await h.http().get("/v1/admin/treasury/wallets").set(asAdmin()))
      .body as AllocationWallet[];
    expect(wallets.find((w) => w.slug === "security")?.obligation?.monthlyAmountCents).toBe(
      185_000,
    );

    await h
      .http()
      .put("/v1/admin/treasury/wallets/telecoms")
      .set(asAdmin())
      .send({
        name: "Connectivity & software",
        category: "operating_expense",
        active: false,
        obligation: { vendor: "Various", monthlyAmountCents: 320_000, dueDay: 15 },
      })
      .expect(200);

    wallets = (await h.http().get("/v1/admin/treasury/wallets").set(asAdmin()))
      .body as AllocationWallet[];
    expect(wallets.find((w) => w.slug === "telecoms")?.active).toBe(false);
    // an inactive bill stops counting as an obligation
    expect((await bundle()).readiness.obligationCount).toBe(6); // 6 seeded − telecoms + security
  });

  it("deletes a wallet nobody has ever allocated to", async () => {
    await h
      .http()
      .put("/v1/admin/treasury/wallets/misc-one-off")
      .set(asAdmin())
      .send({ name: "A mistake", category: "operating_expense" })
      .expect(200);

    await h.http().delete("/v1/admin/treasury/wallets/misc-one-off").set(asAdmin()).expect(204);

    const wallets = (await h.http().get("/v1/admin/treasury/wallets").set(asAdmin()))
      .body as AllocationWallet[];
    expect(wallets.find((w) => w.slug === "misc-one-off")).toBeUndefined();
  });

  it("refuses to delete a wallet with real allocation history", async () => {
    const [wallet] = await h.db.db
      .select()
      .from(allocationWallets)
      .where(eq(allocationWallets.slug, "premises"));
    await h.db.db.insert(allocationTransactions).values({
      walletId: wallet!.id,
      kind: "allocation",
      amountCents: 50_000,
      balanceAfterCents: 50_000,
      reference: "test:1",
      period: "2026-09",
      idempotencyKey: "test-alloc-1",
    });

    const res = await h.http().delete("/v1/admin/treasury/wallets/premises").set(asAdmin()).send();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("wallet_has_history");
    // switching it off instead must still work -- the point of the refusal
    await h
      .http()
      .put("/v1/admin/treasury/wallets/premises")
      .set(asAdmin())
      .send({ name: "Premises rent", category: "operating_expense", active: false })
      .expect(200);
  });

  it("refuses to delete the retained-earnings sink", async () => {
    const res = await h.http().delete("/v1/admin/treasury/wallets/retained").set(asAdmin()).send();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("retained_earnings_wallet");
  });

  it("switching VAT on charges it, and back off stops issuing tax invoices", async () => {
    await h
      .http()
      .put("/v1/admin/settings/vat")
      .set(asAdmin())
      .send({ registered: true, bps: 1_500 })
      .expect(200);
    expect(await settings.vatBps()).toBe(1_500);

    await h
      .http()
      .put("/v1/admin/settings/vat")
      .set(asAdmin())
      .send({ registered: false, bps: 1_500 })
      .expect(200);
    const s = await bundle();
    expect(s.vat.registered).toBe(false);
    expect(s.readiness.issuesTaxInvoices).toBe(false);
    expect(await settings.vatBps()).toBe(0);
  });

  it("changing the driver earning rule takes effect but never rewrites a past settlement", async () => {
    const before = (await bundle()).settlement;
    await h
      .http()
      .put("/v1/admin/settings/settlement-rules")
      .set(asAdmin())
      .send({ ...before, driverShareBps: 3_500 })
      .expect(200);
    const rules = await settings.get("settlement.rules");
    expect(rules.driverShareBps).toBe(3_500);
    // Fuel is no longer a settlement setting: it comes from the cost model, so there is one
    // answer to what a kilometre costs rather than two that drift apart.
    expect(rules.failurePolicy.damaged).toBe("refund");
    // snapshotting onto each settlement is what protects history; see dispatch.test.ts
  });

  it("finance can look but not touch; dispatchers cannot look at all", async () => {
    await h.http().get("/v1/admin/settings").set(asFinance()).expect(200);
    await h
      .http()
      .put("/v1/admin/settings/vat")
      .set(asFinance())
      .send({ registered: false, bps: 1_500 })
      .expect(403);
    await h.http().get("/v1/admin/settings").set(asDispatcher()).expect(403);
  });

  it("rejects a malformed tax profile rather than printing nonsense on an invoice", async () => {
    const s = await bundle();
    const res = await h
      .http()
      .put("/v1/admin/settings/company-profile")
      .set(asAdmin())
      .send({ ...s.company, legalName: "", email: "not-an-email" });
    expect(res.status).toBe(422);
  });

  it("audits every change, because these numbers decide what customers are charged", async () => {
    const s = await bundle();
    await h
      .http()
      .put("/v1/admin/settings/company-profile")
      .set(asAdmin())
      .send({ ...s.company, vatNumber: "4999888777" })
      .expect(200);
    const audit = (await h.http().get("/v1/admin/audit?limit=20").set(asAdmin()).expect(200)).body;
    const entry = (audit.items as { action: string; entityId: string; after: unknown }[]).find(
      (a) => a.action === "settings.update" && a.entityId === "company.tax_profile",
    );
    expect(entry).toBeTruthy();
    expect((entry!.after as { vatNumber: string }).vatNumber).toBe("4999888777");
  });

  /*
    `get` throws when a key has no row and most callers do not catch it, so a key added after
    a database was seeded takes out every endpoint that reads it. That happened: the admin
    settings endpoint 500'd on a missing notifications.admin_copy, which hid the very panel
    for setting it.
  */
  it("announces a message on every page without touching bookings, and hides it when taken down", async () => {
    const put = (body: object, headers = asAdmin()) =>
      h.http().put("/v1/admin/settings/site-message").set(headers).send(body);
    const status = async () => (await h.http().get("/v1/public/site-status").expect(200)).body;
    expect(await status()).toEqual({ bookingsOpen: true, message: null });

    await put({ visible: true, message: "  Closed on 25 December. " }).expect(200);
    expect(await status()).toEqual({ bookingsOpen: true, message: "Closed on 25 December." });

    // Taken down: gone from the public answer, kept for the operator to put back up.
    await put({ visible: false, message: "Closed on 25 December." }).expect(200);
    expect(await status()).toEqual({ bookingsOpen: true, message: null });
    expect((await bundle()).siteMessage.message).toBe("Closed on 25 December.");

    await put({ visible: true, message: "   " }).expect(422);
    await put({ visible: true, message: "hello" }, asFinance()).expect(403);
  });

  it("reads a booking switch saved back when it carried its own wording", async () => {
    // Production holds exactly this row, so deploying must not need anyone to re-save it.
    await h.db.db
      .update(settingsTable)
      .set({ value: { open: true, message: "Online" } })
      .where(eq(settingsTable.key, "booking.intake"));
    settings.invalidate();
    expect((await h.http().get("/v1/public/site-status").expect(200)).body).toEqual({
      bookingsOpen: true,
      message: null,
    });
    expect((await bundle()).bookingIntake).toEqual({ open: true });
  });

  it("puts a setting back at its default when its row is missing", async () => {
    await h.db.db.delete(settingsTable).where(eq(settingsTable.key, "notifications.admin_copy"));
    settings.invalidate();

    await settings.onModuleInit();

    const value = await settings.get("notifications.admin_copy");
    expect(value.address).toBeTruthy();
    // Off until somebody names an address that can receive: a blind copy to a mailbox that
    // does not exist bounces every message we send.
    expect(value.enabled).toBe(false);
  });

  it("does not reset a setting somebody has already configured", async () => {
    await settings.set("notifications.admin_copy", {
      enabled: true,
      address: "ops@example.co.za",
      kinds: "all",
    });

    await settings.onModuleInit();

    const value = await settings.get("notifications.admin_copy");
    expect(value.address).toBe("ops@example.co.za");
    expect(value.enabled).toBe(true);
  });
});
