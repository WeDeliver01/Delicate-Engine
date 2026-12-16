"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BOOKINGS_CLOSED_MESSAGE,
  driverEarningCents,
  fuelCostCentsPerKm,
  variableCostCentsPerKm,
  type CompanyTaxProfile,
  type CostModel,
  type OperationsSettings,
  type SettingsBundle,
  type BookingIntake,
  type BookingLimits,
  type SettlementRules,
  type SiteMessage,
  type VatSettings,
} from "@delicate/contracts";
import { api, ApiRequestError } from "@/lib/api";
import { rands } from "@/lib/money";
import { useMe } from "@/components/use-me";

/**
 * The numbers the business owns. Everything here was seed-only until now, which meant the VAT
 * number on a tax invoice and the rate a driver is paid could only be changed by a developer.
 */
export default function AdminSettings() {
  const qc = useQueryClient();
  const me = useMe();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const onError = (e: unknown) => {
    setSaved(null);
    setError(e instanceof ApiRequestError ? e.message : String(e));
  };

  const s = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => api<SettingsBundle>("/v1/admin/settings"),
  });
  const integrations = useQuery({
    queryKey: ["admin", "integrations"],
    queryFn: () => api<Integration[]>("/v1/admin/integrations"),
  });

  const canWrite = me.data?.user.platformRole === "super_admin";

  // Each group saves separately, so the audit trail says which numbers actually changed.
  const done = (what: string) => {
    setError(null);
    setSaved(what);
    void qc.invalidateQueries({ queryKey: ["admin"] });
  };
  const saved_ = (label: string) => () => done(`${label} saved.`);
  const company = useMutation({
    mutationFn: (body: CompanyTaxProfile) =>
      api("/v1/admin/settings/company-profile", { method: "PUT", json: body }),
    onSuccess: saved_("Company identity"),
    onError,
  });
  const terms = useMutation({
    mutationFn: (body: { terms: string }) =>
      api("/v1/admin/settings/waybill-terms", { method: "PUT", json: body }),
    onSuccess: saved_("Waybill terms"),
    onError,
  });
  const vat = useMutation({
    mutationFn: (body: VatSettings) => api("/v1/admin/settings/vat", { method: "PUT", json: body }),
    onSuccess: saved_("VAT"),
    onError,
  });
  const ops = useMutation({
    mutationFn: (body: OperationsSettings) =>
      api("/v1/admin/settings/operations", { method: "PUT", json: body }),
    onSuccess: saved_("Operations"),
    onError,
  });
  const bookingLimits = useMutation({
    mutationFn: (body: BookingLimits) =>
      api("/v1/admin/settings/booking-limits", { method: "PUT", json: body }),
    onSuccess: saved_("What one delivery can carry"),
    onError,
  });
  const bookingIntake = useMutation({
    mutationFn: (body: BookingIntake) =>
      api("/v1/admin/settings/booking-intake", { method: "PUT", json: body }),
    onSuccess: (_, body) =>
      done(body.open ? "You are online." : "You are offline. New bookings are refused."),
    onError,
  });
  const siteMessage = useMutation({
    mutationFn: (body: SiteMessage) =>
      api("/v1/admin/settings/site-message", { method: "PUT", json: body }),
    onSuccess: (_, body) =>
      done(body.visible ? "Message saved for every page." : "Message taken down."),
    onError,
  });
  const settlement = useMutation({
    mutationFn: (body: SettlementRules) =>
      api("/v1/admin/settings/settlement-rules", { method: "PUT", json: body }),
    onSuccess: saved_("Driver earnings & fuel"),
    onError,
  });
  const costModel = useMutation({
    mutationFn: (body: CostModel) =>
      api("/v1/admin/settings/cost-model", { method: "PUT", json: body }),
    onSuccess: saved_("What a delivery actually costs"),
    onError,
  });

  if (!s.data) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <p className="eyebrow mb-1.5">Management</p>
        <h1 className="page-title">Settings</h1>
        <p className="text-sm text-muted">
          Who the company is on a tax invoice, whether it charges VAT, and what a delivery costs to
          run. Every change is audited.
        </p>
      </header>

      {error && <p className="alert-error">{error}</p>}
      {saved && <p className="alert-success">{saved}</p>}
      {!canWrite && (
        <p className="rounded-xl border border-[#D2D2D7] bg-white p-3 text-sm text-muted">
          You can see these, but only a super admin can change them.
        </p>
      )}

      <SiteStatusCard
        open={s.data.bookingIntake.open}
        message={s.data.siteMessage}
        disabled={!canWrite || bookingIntake.isPending || siteMessage.isPending}
        onOpen={(open) => bookingIntake.mutate({ open })}
        onMessage={(v) => siteMessage.mutate(v)}
      />

      <Readiness readiness={s.data.readiness} />

      <CompanyCard
        initial={s.data.company}
        disabled={!canWrite || company.isPending}
        onSave={(v) => company.mutate(v)}
      />
      <VatCard
        initial={s.data.vat}
        disabled={!canWrite || vat.isPending}
        onSave={(v) => vat.mutate(v)}
      />
      <OperationsCard
        initial={s.data.operations}
        disabled={!canWrite || ops.isPending}
        onSave={(v) => ops.mutate(v)}
      />
      <BookingLimitsCard
        initial={s.data.bookingLimits}
        disabled={!canWrite || bookingLimits.isPending}
        onSave={(v) => bookingLimits.mutate(v)}
      />
      <CostModelCard
        initial={s.data.costModel}
        disabled={!canWrite || costModel.isPending}
        onSave={(v) => costModel.mutate(v)}
      />
      <SettlementCard
        initial={s.data.settlement}
        costModel={s.data.costModel}
        disabled={!canWrite || settlement.isPending}
        onSave={(v) => settlement.mutate(v)}
      />

      <WaybillTermsCard
        initial={s.data.waybillTerms}
        disabled={!canWrite || terms.isPending}
        onSave={(v) => terms.mutate({ terms: v })}
      />

      {integrations.data && <Integrations rows={integrations.data} />}
    </div>
  );
}

interface Integration {
  key: string;
  name: string;
  purpose: string;
  configured: boolean;
  using: string;
  changeIn: "console" | "environment";
  action: string | null;
}

/**
 * Everything the engine depends on outside itself. Secrets stay in the environment — an API key
 * typed into a web form ends up in a database backup — so this says which is which.
 */
function Integrations({ rows }: { rows: Integration[] }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="section-title">What is switched on</h2>
          <p className="mt-0.5 text-xs text-muted">
            Business details are changed here; credentials live in the environment, because an API
            key typed into a web form ends up in a backup.
          </p>
        </div>
        <span className={rows.every((r) => r.configured) ? "chip chip-good" : "chip chip-warn"}>
          {rows.filter((r) => r.configured).length} of {rows.length} live
        </span>
      </div>
      <ul className="divide-y divide-black/[0.06]">
        {rows.map((r) => (
          <li key={r.key} className="px-5 py-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.name}</span>
              <span className={r.configured ? "chip chip-good" : "chip chip-warn"}>
                {r.configured ? "live" : "off"}
              </span>
              <span className="chip chip-outline">
                {r.changeIn === "console" ? "set here" : "set in environment"}
              </span>
            </div>
            <p className="mt-1 text-sm text-subtle">{r.purpose}</p>
            <p className="mt-1 text-xs text-muted">Currently: {r.using}</p>
            {r.action && <p className="mt-1 text-xs text-[#8A5A12]">{r.action}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Readiness({ readiness }: { readiness: SettingsBundle["readiness"] }) {
  const blocking = readiness.missing.filter((m) => m.severity === "blocking");
  return (
    <section
      className={`rounded-xl border p-5 ${blocking.length ? "border-[#F3C6D9] bg-[#FCEEF4]" : "border-line bg-white"}`}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="section-title">Document readiness</h2>
        <span
          className={`rounded-full px-3 py-0.5 text-xs ${readiness.issuesTaxInvoices ? "bg-[#E7F5EC] text-[#1B7F4B]" : "bg-[#FDF3E3] text-[#8A5A12]"}`}
        >
          {readiness.issuesTaxInvoices ? "issuing TAX INVOICEs" : "issuing plain INVOICEs"}
        </span>
      </div>
      {readiness.missing.length === 0 ? (
        <p className="mt-2 text-sm text-[#1B7F4B]">Everything is filled in.</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {readiness.missing.map((m) => (
            <li key={m.field} className="flex gap-2">
              <span className={m.severity === "blocking" ? "text-[#C13B73]" : "text-[#8A5A12]"}>
                {m.severity === "blocking" ? "●" : "○"}
              </span>
              <span>
                <span className="font-mono text-xs">{m.field}</span>, {m.why}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">
        {readiness.obligationCount} monthly bill(s) configured in{" "}
        <a href="/admin/treasury" className="underline">
          treasury
        </a>
        .
      </p>
    </section>
  );
}

function CompanyCard({
  initial,
  disabled,
  onSave,
}: {
  initial: CompanyTaxProfile;
  disabled: boolean;
  onSave: (v: CompanyTaxProfile) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const set = (patch: Partial<CompanyTaxProfile>) => setV({ ...v, ...patch });

  return (
    <Card
      title="Company identity"
      hint="Printed on every invoice and credit note, and snapshotted onto each document at issue, so changing it later never rewrites an old invoice."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Text label="Legal name" value={v.legalName} onChange={(x) => set({ legalName: x })} />
        <Text
          label="Trading name"
          value={v.tradingName ?? ""}
          onChange={(x) => set({ tradingName: x || null })}
        />
        <Text
          label="Company registration number"
          value={v.registrationNumber ?? ""}
          onChange={(x) => set({ registrationNumber: x || null })}
          placeholder="2019/123456/07"
        />
        <Text
          label="VAT number"
          value={v.vatNumber ?? ""}
          onChange={(x) => set({ vatNumber: x || null })}
          placeholder="4123456789"
          hint="Leave blank if not registered; documents then issue as a plain INVOICE."
        />
        <Text label="Accounts email" value={v.email} onChange={(x) => set({ email: x })} />
        <Text label="Phone" value={v.phone} onChange={(x) => set({ phone: x })} />
      </div>

      <h3 className="mt-6 label-mini">Registered address</h3>
      <AddressFields value={v.address} onChange={(address) => set({ address })} />

      <h3 className="mt-6 label-mini">Banking details</h3>
      <p className="text-xs text-muted">
        Printed on invoices so a postpaid customer knows where to pay.
      </p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <Text
          label="Bank"
          value={v.bank.bankName}
          onChange={(x) => set({ bank: { ...v.bank, bankName: x } })}
        />
        <Text
          label="Account name"
          value={v.bank.accountName}
          onChange={(x) => set({ bank: { ...v.bank, accountName: x } })}
        />
        <Text
          label="Account number"
          value={v.bank.accountNumber}
          onChange={(x) => set({ bank: { ...v.bank, accountNumber: x } })}
        />
        <Text
          label="Branch code"
          value={v.bank.branchCode}
          onChange={(x) => set({ bank: { ...v.bank, branchCode: x } })}
        />
      </div>
    </Card>
  );
}

function VatCard({
  initial,
  disabled,
  onSave,
}: {
  initial: VatSettings;
  disabled: boolean;
  onSave: (v: VatSettings) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  return (
    <Card
      title="VAT"
      hint="Switching VAT off stops it being added to quotes and removes the VAT line from documents. It does not touch invoices already issued."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={v.registered}
          onChange={(e) => setV({ ...v, registered: e.target.checked })}
          className="h-4 w-4"
        />
        The company is registered for VAT
      </label>
      <div className="mt-4 max-w-xs">
        <Num
          label="VAT rate (basis points)"
          value={v.bps}
          onChange={(x) => setV({ ...v, bps: x })}
          hint={`${(v.bps / 100).toFixed(2)}%, South Africa is 1500.`}
        />
      </div>
    </Card>
  );
}

function OperationsCard({
  initial,
  disabled,
  onSave,
}: {
  initial: OperationsSettings;
  disabled: boolean;
  onSave: (v: OperationsSettings) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  return (
    <Card
      title="Operations"
      hint="The depot is where every route starts and ends, so it is part of the price of every booking."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      <AddressFields
        value={v.depotAddress}
        onChange={(depotAddress) => setV({ ...v, depotAddress })}
      />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Text label="Timezone" value={v.timezone} onChange={(x) => setV({ ...v, timezone: x })} />
        <Num
          label="Same-day cut-off (minutes past midnight)"
          value={v.sameDayCutoffMinutes}
          onChange={(x) => setV({ ...v, sameDayCutoffMinutes: x })}
          hint={clock(v.sameDayCutoffMinutes)}
        />
      </div>
    </Card>
  );
}

/**
 * Whether we are open, and what the whole site is being told. First on the page because, while
 * we are offline, nothing else here matters to a customer.
 *
 * Two controls that never touch each other: going offline needs no wording, and a message can
 * go up while bookings carry on. Both act when pressed rather than waiting for a Save, since
 * the state on screen has to be the state customers are in.
 */
function SiteStatusCard({
  open,
  message,
  disabled,
  onOpen,
  onMessage,
}: {
  open: boolean;
  message: SiteMessage;
  disabled: boolean;
  onOpen: (open: boolean) => void;
  onMessage: (v: SiteMessage) => void;
}) {
  const [text, setText] = useState(message.message);
  useEffect(() => setText(message.message), [message.message]);
  const draft = text.trim();
  const unchanged = message.visible && draft === message.message;

  return (
    <section className="panel">
      <div className="panel-head">
        <div className="min-w-0 flex-1">
          <h2 className="section-title">{open ? "You are online" : "You are offline"}</h2>
          <p className="mt-0.5 text-sm text-muted">
            {open
              ? "Customers, the console and integrations can all make new bookings."
              : `Every new booking is refused, and every page says “${BOOKINGS_CLOSED_MESSAGE}” Bookings already made carry on as normal.`}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={open}
          aria-label="Taking new bookings"
          disabled={disabled}
          onClick={() => onOpen(!open)}
          className={`flex h-10 w-[112px] shrink-0 items-center rounded-full p-1 text-sm font-semibold text-white transition-colors disabled:opacity-45 ${
            open ? "flex-row-reverse bg-[#1B7F4B]" : "bg-subtle"
          }`}
        >
          <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded-full bg-white shadow" />
          <span className="flex-1 text-center">{open ? "Online" : "Offline"}</span>
        </button>
      </div>

      <div className="panel-body">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium" id="site-message-label">
            Site-wide message
          </h3>
          <span className={message.visible ? "chip chip-good" : "chip chip-neutral"}>
            {message.visible ? "showing" : "not showing"}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">
          Shown across the top of every page to everyone: customers, drivers, the office and
          visitors. Works whether you are online or offline, and can take about a minute to reach
          people.
        </p>
        <textarea
          aria-labelledby="site-message-label"
          className="input mt-3 w-full"
          rows={2}
          maxLength={300}
          placeholder="We are closed on 25 and 26 December. Deliveries resume on the 27th."
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || draft.length === 0 || unchanged}
            onClick={() => onMessage({ visible: true, message: draft })}
          >
            {message.visible ? "Update message" : "Show on every page"}
          </button>
          {message.visible && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={disabled}
              onClick={() => onMessage({ ...message, visible: false })}
            >
              Take it down
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * What one driver may be asked to take to one address.
 *
 * A fleet question, not a software one, and it changes when the vehicles do — so it is here
 * rather than in a constant. The booking form reads the same numbers and stops a customer
 * before they have filled in a form the engine was always going to refuse.
 */
function BookingLimitsCard({
  initial,
  disabled,
  onSave,
}: {
  initial: BookingLimits;
  disabled: boolean;
  onSave: (v: BookingLimits) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  return (
    <Card
      title="What one delivery can carry"
      hint="Applies to each address on a booking, from the moment you save. Bookings already made are untouched."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Num
          label="Parcels per delivery"
          value={v.maxParcelsPerDrop}
          onChange={(x) => setV({ ...v, maxParcelsPerDrop: x })}
          hint="Counting quantities: six cupcake boxes is six."
        />
        <Num
          label="Different parcels per delivery"
          value={v.maxParcelLinesPerDrop}
          onChange={(x) => setV({ ...v, maxParcelLinesPerDrop: x })}
          hint="Lines on the booking form, whatever the quantities."
        />
        <Num
          label="Kilograms per delivery"
          value={v.maxWeightKgPerDrop ?? 0}
          onChange={(x) => setV({ ...v, maxWeightKgPerDrop: x > 0 ? x : null })}
          hint={
            v.maxWeightKgPerDrop == null
              ? "0 means no weight limit beyond each package type's own."
              : "Unweighed parcels count as what their package type holds."
          }
        />
      </div>
    </Card>
  );
}

/**
 * What a delivery actually costs the business, and the margin every quote must clear over
 * it. Set once here, enforced on every rate card: that one shared answer to "what does this
 * cost us" is what makes the floor fair rather than a number one account happens to have.
 *
 * Reads as "off" to the engine while fuel price, vehicle wear and driver cost are all zero
 * -- the same way the dated surcharges ship at zero until someone sets them. Nothing changes
 * for a customer until this is filled in with real numbers and saved.
 */
function CostModelCard({
  initial,
  disabled,
  onSave,
}: {
  initial: CostModel;
  disabled: boolean;
  onSave: (v: CostModel) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const on =
    v.fuelPriceCentsPerLitre > 0 || v.vehicleWearCentsPerKm > 0 || v.driverCostCentsPerHour > 0;
  const perKm = Math.round(variableCostCentsPerKm(v));

  return (
    <Card
      title="What a delivery actually costs"
      hint="The floor under every quote, whatever its rate card says. A quote priced below this is lifted up to it automatically; see the note at the bottom."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      {!on && (
        <p className="alert-info mb-4">
          Off for now: fuel price, vehicle wear and driver cost are all zero, so the floor computes
          to zero and nothing you quote is affected. Fill in real numbers below and save to switch
          it on.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Num
          label="Fuel price (cents/litre)"
          value={v.fuelPriceCentsPerLitre}
          onChange={(x) => setV({ ...v, fuelPriceCentsPerLitre: x })}
          hint={`${rands(v.fuelPriceCentsPerLitre)} per litre, the published price changes monthly, so this should too`}
        />
        <Num
          label="Fuel consumption (L / 100 km)"
          step="0.1"
          value={v.fuelConsumptionL100km}
          onChange={(x) => setV({ ...v, fuelConsumptionL100km: x })}
          hint="Fleet average, loaded."
        />
        <Num
          label="Vehicle wear (cents/km)"
          value={v.vehicleWearCentsPerKm}
          onChange={(x) => setV({ ...v, vehicleWearCentsPerKm: x })}
          hint={`${rands(v.vehicleWearCentsPerKm)} per km: tyres, services, repairs`}
        />
        <Num
          label="Driver cost (cents/hour)"
          value={v.driverCostCentsPerHour}
          onChange={(x) => setV({ ...v, driverCostCentsPerHour: x })}
          hint={`${rands(v.driverCostCentsPerHour)} per hour, fully loaded: UIF, leave, overtime`}
        />
        <Num
          label="Effective speed (km/h)"
          value={v.effectiveSpeedKmh}
          onChange={(x) => setV({ ...v, effectiveSpeedKmh: x })}
          hint="Including traffic and stops, not the speed limit."
        />
        <Num
          label="Target margin (%)"
          step="0.1"
          value={v.targetMarginBps / 100}
          onChange={(x) => setV({ ...v, targetMarginBps: Math.round(x * 100) })}
          hint="Every quote is lifted to clear this over direct cost, never just aimed at it."
        />
        <Num
          label="Time at collection (minutes)"
          value={v.collectionMinutes}
          onChange={(x) => setV({ ...v, collectionMinutes: x })}
          hint="Once per booking, however many drops."
        />
        <Num
          label="Time per drop (minutes)"
          value={v.dropMinutes}
          onChange={(x) => setV({ ...v, dropMinutes: x })}
        />
      </div>
      <p className="mt-4 rounded-xl bg-canvas p-3 text-xs text-subtle">
        Variable cost right now: <span className="figure">{rands(perKm)} per kilometre</span>,
        before driver time, fuel and wear, derived from the numbers above, not entered separately.{" "}
        {on
          ? "This is live: any quote priced below cost is raised to clear the margin target."
          : "Still off until fuel price, wear or driver cost is above zero."}
      </p>
    </Card>
  );
}

/** The worked example under the driver share: a R500 delivery, excluding VAT. */
const EXAMPLE_CHARGE = 50_000;

function SettlementCard({
  initial,
  costModel,
  disabled,
  onSave,
}: {
  initial: SettlementRules;
  costModel: CostModel;
  disabled: boolean;
  onSave: (v: SettlementRules) => void;
}) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const exampleFuel = Math.round(20 * fuelCostCentsPerKm(costModel));
  return (
    <Card
      title="Driver earnings & fuel"
      hint="Applied to every delivery from the moment you save, and snapshotted onto each settlement, so past settlements never change."
      disabled={disabled}
      onSave={() => onSave(v)}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Num
          label="Driver share (%)"
          step="0.1"
          value={v.driverShareBps / 100}
          onChange={(x) => setV({ ...v, driverShareBps: Math.round(x * 100) })}
          hint="Of each delivery's charge excluding VAT, after its fuel. Not per drop, per km or per hour."
        />
      </div>

      {/*
        Fuel is not edited here any more: it comes from the cost model above, so pricing and
        settlement cannot drift apart on what a kilometre costs.
      */}
      <fieldset className="mt-4">
        <legend className="label-mini">When a delivery fails</legend>
        <p className="mb-2 text-xs text-subtle">
          We drove there either way. A recipient who was out, gave a wrong address or sent it back
          has had the work done; something we damaged is ours to refund.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["recipient_unavailable", "Nobody there"],
              ["wrong_address", "Wrong address given"],
              ["refused", "Refused on arrival"],
              ["damaged", "Damaged by us"],
              ["other", "Something else"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-3 text-sm">
              <span>{label}</span>
              <select
                value={v.failurePolicy[key]}
                onChange={(e) =>
                  setV({
                    ...v,
                    failurePolicy: { ...v.failurePolicy, [key]: e.target.value },
                  })
                }
                className="input px-2 py-1 text-xs"
              >
                <option value="charge">Keep the money</option>
                <option value="refund">Refund it</option>
                <option value="review">Hold for review</option>
              </select>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mt-4 rounded-xl bg-canvas p-3 text-xs text-subtle">
        A delivery charged <span className="figure">{rands(EXAMPLE_CHARGE)}</span> excluding VAT
        that drives 20 km uses <span className="figure">{rands(exampleFuel)}</span> of fuel, which
        leaves <span className="figure">{rands(Math.max(0, EXAMPLE_CHARGE - exampleFuel))}</span>.
        The driver earns{" "}
        <span className="figure">{rands(driverEarningCents(v, EXAMPLE_CHARGE, exampleFuel))}</span>{" "}
        of it. Fuel comes from the cost model above.
      </p>
    </Card>
  );
}

// ── building blocks ───────────────────────────────────────────────────────────

function Card({
  title,
  hint,
  disabled,
  onSave,
  children,
}: {
  title: string;
  hint: string;
  disabled: boolean;
  onSave: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="panel p-5">
      <h2 className="section-title">{title}</h2>
      <p className="mt-1 text-sm text-muted">{hint}</p>
      <div className="mt-4">{children}</div>
      <button onClick={onSave} disabled={disabled} className="mt-5 btn btn-primary">
        Save {title.toLowerCase()}
      </button>
    </section>
  );
}

function AddressFields({
  value,
  onChange,
}: {
  value: CompanyTaxProfile["address"];
  onChange: (v: CompanyTaxProfile["address"]) => void;
}) {
  const set = (patch: Partial<CompanyTaxProfile["address"]>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Text
          label="Address as printed"
          value={value.formatted}
          onChange={(x) => set({ formatted: x })}
        />
      </div>
      <Text label="Street" value={value.line1 ?? ""} onChange={(x) => set({ line1: x || null })} />
      <Text
        label="Suburb"
        value={value.suburb ?? ""}
        onChange={(x) => set({ suburb: x || null })}
      />
      <Text label="City" value={value.city ?? ""} onChange={(x) => set({ city: x || null })} />
      <Text
        label="Postal code"
        value={value.postalCode ?? ""}
        onChange={(x) => set({ postalCode: x || null })}
      />
      <Num
        label="Latitude"
        value={value.location.lat}
        step="any"
        onChange={(x) => set({ location: { ...value.location, lat: x } })}
      />
      <Num
        label="Longitude"
        value={value.location.lng}
        step="any"
        onChange={(x) => set({ location: { ...value.location, lng: x } })}
      />
    </div>
  );
}

function Text({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="label-mini">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full input"
      />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function Num({
  label,
  value,
  onChange,
  hint,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
  step?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="label-mini">{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full input font-mono"
      />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * The small print at the foot of every waybill.
 *
 * A signed waybill is evidence in a dispute about what was handed over, so the wording is the
 * operator's, not ours. Changing it affects waybills printed from now on; one already printed
 * and signed carries whatever it was printed with, which is the point of it being paper.
 */
function WaybillTermsCard({
  initial,
  disabled,
  onSave,
}: {
  initial: string;
  disabled: boolean;
  onSave: (v: string) => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <Card
      title="Waybill terms"
      hint="Printed at the foot of every waybill, above the signature blocks."
      disabled={disabled}
      onSave={() => onSave(text)}
    >
      <label className="block">
        <span className="field-label">Conditions of carriage</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          maxLength={4000}
          className="input mt-1 font-sans"
        />
        <span className="field-hint">
          {text.length} of 4000 characters. Keep it short enough to be read on a doorstep.
        </span>
      </label>
    </Card>
  );
}
