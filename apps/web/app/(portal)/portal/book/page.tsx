"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BOOKINGS_CLOSED_MESSAGE,
  type Address,
  type Booking,
  type CatalogResponse,
  type PackageType,
  type Quote,
  type PublicSlotAvailability,
  type TimedWindow,
  type PublicWindowBandAvailability,
  type WalletSummary,
} from "@delicate/contracts";
import { useMe } from "@/components/use-me";
import { InfoHint } from "@/components/ui";
import { api, ApiRequestError } from "@/lib/api";
import { rands } from "@/lib/money";
import { AddressInput } from "@/components/booking/address-input";
import { Breakdown } from "@/components/booking/breakdown";
import { SlotCalendar } from "@/components/booking/slot-calendar";
import { PayShortfall } from "@/components/booking/pay-shortfall";
import { useCollectionPoint } from "@/components/booking/use-collection-point";
import { track } from "@/lib/telemetry";

/** One kind of thing at one address: three cupcake boxes is one line, not three. */
type Parcel = {
  packageTypeId: string;
  quantity: number;
  weightKg: string;
  description: string;
};

type Drop = {
  address: Address | null;
  name: string;
  phone: string;
  altPhone: string;
  email: string;
  instructions: string;
  parcels: Parcel[];
};

const emptyParcel = (): Parcel => ({
  packageTypeId: "",
  quantity: 1,
  weightKg: "",
  description: "",
});

const emptyDrop = (): Drop => ({
  address: null,
  name: "",
  phone: "",
  altPhone: "",
  email: "",
  instructions: "",
  parcels: [emptyParcel()],
});

/**
 * New booking: details → quote (persisted, on the account's rate card) → slot (Standard only)
 * → confirm. The confirm step is one engine call that reserves the slot and holds the funds
 * atomically, so the customer sees exactly one of: confirmed, insufficient funds, slot taken.
 *
 * Laid out across the full width rather than as a narrow column with a mostly-empty margin.
 * The form is long, most of it is short fields, and stacking them one per row means scrolling
 * past a screen of whitespace to reach the button. Collection and options are settings you set
 * once and leave; drops are the part that grows. So those get their own columns, and the price
 * stays in view beside them instead of arriving at the bottom.
 */
export default function BookPage() {
  return (
    <Suspense fallback={<p className="lede">Loading…</p>}>
      <Book />
    </Suspense>
  );
}

function Book() {
  const me = useMe();
  const params = useSearchParams();
  const resumeQuoteId = params.get("quote");
  /*
    Back from the payment gateway. The money is credited by a webhook, not by this redirect,
    so arriving here proves nothing except that they went — the wallet is polled until it
    actually shows up, and the booking waits.
  */
  const paymentReturned = params.get("result") === "return";
  const router = useRouter();
  const qc = useQueryClient();
  const account = me.activeAccount;

  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogResponse>("/v1/public/catalog", { account: null }),
  });
  const wallet = useQuery({
    queryKey: ["account", account?.id, "wallet"],
    queryFn: () => api<WalletSummary>("/v1/account/wallet"),
    enabled: !!account,
    // Only while we are expecting money: the webhook lands seconds after the customer does.
    refetchInterval: paymentReturned ? 4_000 : false,
  });

  const [serviceLevel, setServiceLevel] = useState("standard");
  const [collection, setCollection] = useState<Address | null>(null);
  const [collectionName, setCollectionName] = useState("");
  const [collectionPhone, setCollectionPhone] = useState("");
  const [collectionNotes, setCollectionNotes] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [drops, setDrops] = useState<Drop[]>([emptyDrop()]);
  const [opts, setOpts] = useState({
    liabilityCover: false,
    declaredValue: "",
    earlyCollection: false,
    signatureOnDelivery: false,
    weddingVenue: false,
  });

  /**
   * The customer's side of the form fills itself in. They collect from the same place every
   * time, and asking again on every booking is a question we already know the answer to.
   * Only applied while the fields are untouched, so it never overwrites something typed.
   */
  const collectionPoint = useCollectionPoint();
  useEffect(() => {
    const point = collectionPoint.point;
    if (!point || collection) return;
    setCollection(point.address);
    setCollectionName(point.contact.name);
    setCollectionPhone(point.contact.phone);
    setCollectionNotes(point.instructions ?? "");
  }, [collectionPoint.point, collection]);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [slot, setSlot] = useState<{ date: string; windowKey: string } | null>(null);
  /**
   * The narrow window the customer wants, when they want one.
   *
   * It has to be chosen before the quote, not after: a timed window is priced, and a price the
   * customer did not see is one they did not agree to. The engine refuses a booking whose
   * window differs from the one its quote was priced with, so the two cannot drift.
   */
  const [timedWindow, setTimedWindow] = useState<TimedWindow | null>(null);
  /*
    Which end of the job the hour is for.

    Only the customer knows. A wedding cake is pinned at the door -- it has to be there before
    the guests are -- and a bakery clearing its counter before the lunch rush is pinned at the
    collection. Asking for one time and guessing which they meant is how a delivery is early
    for one of them and late for the other.
  */
  const [windowEnd, setWindowEnd] = useState<"delivery" | "collection">("delivery");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(() => `web-${crypto.randomUUID()}`);

  /**
   * Arriving from a saved quote: fill the form back in from the request it was priced on, and
   * show its price straight away. Booking still goes through the same confirm step, because a
   * quote that expired while it sat in the list must be refused the same way as any other.
   */
  const resumed = useQuery({
    queryKey: ["quote", resumeQuoteId],
    queryFn: () => api<Quote>(`/v1/account/quotes/${resumeQuoteId}`),
    enabled: !!resumeQuoteId,
  });

  useEffect(() => {
    const q = resumed.data;
    if (!q) return;
    const r = q.request;
    setServiceLevel(q.serviceLevelCode);
    setCollection(r.collection.address);
    setCollectionName(r.collection.contact?.name ?? "");
    setCollectionPhone(r.collection.contact?.phone ?? "");
    setCollectionNotes(r.collection.instructions ?? "");
    setDrops(
      r.drops.map((d) => ({
        address: d.address,
        // A quote may have been priced on the address alone, so these are often blank and
        // the booking form is where they get filled in.
        name: d.recipient?.name ?? "",
        phone: d.recipient?.phone ?? "",
        altPhone: d.recipient?.altPhone ?? "",
        email: d.recipient?.email ?? "",
        instructions: d.instructions ?? "",
        parcels:
          d.parcels.length > 0
            ? d.parcels.map((parcel) => ({
                packageTypeId: parcel.packageTypeId,
                quantity: parcel.quantity,
                weightKg: parcel.weightKg != null ? String(parcel.weightKg) : "",
                description: parcel.description ?? "",
              }))
            : [emptyParcel()],
      })),
    );
    setOpts({
      liabilityCover: r.options.liabilityCover ?? false,
      declaredValue: r.options.declaredValueCents ? String(r.options.declaredValueCents / 100) : "",
      earlyCollection: r.options.earlyCollection ?? false,
      signatureOnDelivery: r.options.signatureOnDelivery ?? false,
      weddingVenue: r.options.weddingVenue ?? false,
    });
    // A timed window is part of what the quote was priced on, and the engine refuses a
    // booking whose window differs from its quote's. Losing it here would make every resumed
    // quote with a window unbookable.
    if (r.timedWindow?.delivery) {
      setTimedWindow(r.timedWindow.delivery);
      setWindowEnd("delivery");
    } else if (r.timedWindow?.collection) {
      setTimedWindow(r.timedWindow.collection);
      setWindowEnd("collection");
    }
    // Only offer to book it if the price is still live.
    if (q.status === "priced" && Date.parse(q.expiresAt) > Date.now()) {
      setQuote(q);
      // Back from paying the difference, with a slot already chosen: straight to confirm.
      setStep(params.get("slotDate") ? 4 : 3);
    }
  }, [resumed.data]);

  /*
    The slot they had chosen before being sent off to pay. Carried in the URL rather than
    remembered on the server, because it is a choice, not a reservation — somebody else may
    well have taken the last place in it while the card was being typed, and the confirm step
    is where that is found out, exactly as it would be otherwise.
  */
  const resumeSlotDate = params.get("slotDate");
  const resumeSlotWindow = params.get("slotWindow");
  useEffect(() => {
    if (resumeSlotDate && resumeSlotWindow) {
      setSlot({ date: resumeSlotDate, windowKey: resumeSlotWindow });
    }
  }, [resumeSlotDate, resumeSlotWindow]);

  const limits = catalog.data?.bookingLimits ?? null;
  const packageTypes = useMemo(() => catalog.data?.packageTypes ?? [], [catalog.data]);
  /*
    Forty boxes in one flat dropdown is a list nobody reads to the end. Grouped under the
    operator's own headings it is a list you can scan, and the order is theirs: the
    categories as they sorted them, then anything whose category has since been retired.
  */
  const packageGroups = useMemo(() => {
    const order = catalog.data?.packageCategories ?? [];
    const groups = new Map<string, PackageType[]>();
    for (const pt of packageTypes) {
      groups.set(pt.category, [...(groups.get(pt.category) ?? []), pt]);
    }
    const named = order.filter((c) => groups.has(c.name)).map((c) => c.name);
    const rest = [...groups.keys()].filter((n) => !named.includes(n)).sort();
    return [...named, ...rest].map((name) => ({ name, items: groups.get(name)! }));
  }, [catalog.data, packageTypes]);
  const sl = catalog.data?.serviceLevels.find((s) => s.code === serviceLevel);
  /** Scheduled in advance (Standard), or collected the same day it is booked (On-demand). */
  const scheduled = sl?.requiresSlot ?? true;
  const windowDate = slot?.date ?? new Date().toISOString().slice(0, 10);
  const bands = useQuery({
    queryKey: ["window-bands", windowDate],
    queryFn: () =>
      api<PublicWindowBandAvailability[]>(`/v1/public/slots/windows/${windowDate}`, {
        account: null,
      }),
  });

  /*
    Both services pick a window; what differs is which days are on offer. The engine decides
    that from the service level rather than taking our word for it — ask about an immediate
    one and the only day it returns is today.
  */
  const slots = useQuery({
    queryKey: ["slots", serviceLevel],
    queryFn: () =>
      api<PublicSlotAvailability[]>(
        `/v1/public/slots/availability?serviceLevel=${encodeURIComponent(serviceLevel)}`,
        { account: null },
      ),
    enabled: !!quote,
  });

  /*
    Standard cannot be booked without one. On-demand asks for one too — the customer wants to
    know roughly when, and dispatch wants the job counted against the day — but if nothing is
    configured for today it goes without, because refusing a last-minute job over a window
    nobody set up would be our problem, not the customer's.
  */
  const slotsOffered = (slots.data ?? []).length > 0;
  const needsSlot = scheduled || slotsOffered;

  /**
   * Everything still missing, field by field.
   *
   * It used to be one boolean that greyed the button out, which tells somebody staring at a
   * long form that they have got something wrong and not a word about what. So the check
   * names each gap, the button stays live, and pressing it marks the fields and says so.
   */
  /*
    Somewhere to collect from, and somewhere to take it. The price panel waits for this rather
    than offering a button that can only fail, and the rest of the form -- names, numbers,
    options -- is caught by `problems` when it is pressed.
  */
  const addressesIn = Boolean(collection) && drops.every((d) => Boolean(d.address));

  const problems = useMemo(() => {
    const out: { field: string; message: string }[] = [];
    if (!collection) {
      out.push({
        field: "collection",
        message: "Choose the collection address from the list of suggestions.",
      });
    }
    // Both ends of the job have a person at them. A driver arriving at a shut gate with a
    // name and no number, or a number and no name, is a delivery that does not happen.
    if (collectionName.trim().length < 2) {
      out.push({
        field: "collectionName",
        message: "Who should the driver ask for at collection?",
      });
    }
    if (collectionPhone.trim().length < 6) {
      out.push({
        field: "collectionPhone",
        message: "Add a phone number for the collection contact.",
      });
    }
    if (opts.liabilityCover && !(Number(opts.declaredValue) > 0)) {
      out.push({
        field: "declaredValue",
        message: "Liability cover needs the value of what you are sending.",
      });
    }
    drops.forEach((d, i) => {
      const where = drops.length > 1 ? `Drop ${i + 1}: ` : "";
      // With several drops the message is "Drop 2: who is receiving this?"; with one there is
      // no prefix, and a sentence has to start like one.
      const add = (field: string, message: string) =>
        out.push({
          field: `drop.${i}.${field}`,
          message: where ? `${where}${message}` : message[0]!.toUpperCase() + message.slice(1),
        });
      if (!d.address) add("address", "choose the delivery address from the list of suggestions.");
      if (d.name.trim().length < 2) add("name", "who is receiving this?");
      if (d.phone.trim().length < 6) add("phone", "add a phone number for the recipient.");
      d.parcels.forEach((parcel, j) => {
        if (!parcel.packageTypeId) {
          add(
            `parcel.${j}`,
            d.parcels.length > 1
              ? `choose what is in parcel ${j + 1}.`
              : "choose what is being sent.",
          );
        }
      });
      // The operator's limits, said in advance rather than as a rejection from the engine.
      const count = d.parcels.reduce((n, parcel) => n + parcel.quantity, 0);
      if (limits && count > limits.maxParcelsPerDrop) {
        add(
          "parcels",
          `one delivery can carry ${limits.maxParcelsPerDrop} parcels; this one has ${count}.`,
        );
      }
      if (limits?.maxWeightKgPerDrop != null) {
        const kg = dropWeightKg(d, packageTypes);
        if (kg > limits.maxWeightKgPerDrop) {
          add(
            "parcels",
            `one delivery can carry ${limits.maxWeightKgPerDrop} kg; this one comes to about ${Math.round(kg)} kg.`,
          );
        }
      }
    });
    return out;
  }, [
    collection,
    collectionName,
    collectionPhone,
    drops,
    opts.liabilityCover,
    opts.declaredValue,
    limits,
    packageTypes,
  ]);

  /** Nothing is marked red until they have asked us for a price. Then everything is. */
  const [checked, setChecked] = useState(false);
  /** The furthest step whose Continue has been pressed: later steps are not marked yet. */
  const [tried, setTried] = useState(-1);
  const problemAt = (field: string) =>
    checked && stepOf(field) <= tried
      ? (problems.find((p) => p.field === field)?.message ?? null)
      : null;

  /** Which of the five steps is showing: speed, collection, deliveries, when, confirm. */
  const [step, setStep] = useState(0);
  /** The step a field lives on, so a problem can take the customer back to it. */
  const stepOf = (field: string) =>
    field === "declaredValue" ? 0 : field.startsWith("collection") ? 1 : 2;
  const problemsFor = (n: number) => problems.filter((p) => stepOf(p.field) === n);
  function focusProblem(field: string) {
    setStep(stepOf(field));
    // After the step has rendered, so the field exists to be scrolled to.
    window.setTimeout(() => {
      const el = document.getElementById(field);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      (el as HTMLInputElement | null)?.focus({ preventScroll: true });
    }, 50);
  }

  function setDrop(i: number, patch: Partial<Drop>) {
    setDrops((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  }

  function setParcel(i: number, j: number, patch: Partial<Parcel>) {
    setDrops((ds) =>
      ds.map((d, di) =>
        di === i
          ? { ...d, parcels: d.parcels.map((p, pi) => (pi === j ? { ...p, ...patch } : p)) }
          : d,
      ),
    );
    clearQuote();
  }

  /** Any edit invalidates the price, so the customer can never confirm a stale one. */
  const clearQuote = () => setQuote(null);

  async function getQuote(): Promise<boolean> {
    setChecked(true);
    setTried(2);
    if (problems.length > 0) {
      focusProblem(problems[0]!.field);
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const q = await api<Quote>("/v1/account/quotes", {
        method: "POST",
        json: {
          serviceLevelCode: serviceLevel,
          collection: {
            address: collection,
            // Always, now: the engine refuses a booking whose collection has nobody at it.
            contact: {
              name: collectionName,
              phone: collectionPhone,
              altPhone: null,
              email: null,
            },
            instructions: collectionNotes || null,
          },
          drops: drops.map((d) => ({
            address: d.address,
            recipient: {
              name: d.name,
              phone: d.phone,
              altPhone: d.altPhone || null,
              email: d.email || null,
            },
            instructions: d.instructions || null,
            parcels: d.parcels.map((parcel) => ({
              packageTypeId: parcel.packageTypeId,
              quantity: parcel.quantity,
              weightKg: parcel.weightKg ? Number(parcel.weightKg) : null,
              description: parcel.description || null,
            })),
          })),
          options: {
            liabilityCover: opts.liabilityCover,
            declaredValueCents: opts.liabilityCover
              ? Math.round(Number(opts.declaredValue || 0) * 100)
              : 0,
            earlyCollection: opts.earlyCollection,
            signatureOnDelivery: opts.signatureOnDelivery,
            weddingVenue: opts.weddingVenue,
          },
          ...(timedWindow ? { timedWindow: timedWindowFor(windowEnd, timedWindow) } : {}),
        },
      });
      setQuote(q);
      setSlot(null);
      return true;
    } catch (err) {
      setError(err instanceof ApiRequestError ? describeError(err) : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!quote) return;
    if (needsSlot && !slot) {
      setError("Pick the day and the time window for the delivery first.");
      setStep(3);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const b = await api<Booking>("/v1/account/bookings", {
        method: "POST",
        json: {
          quoteId: quote.id,
          slot: needsSlot ? slot : undefined,
          idempotencyKey,
          customerReference: customerReference.trim() || undefined,
          // Must match what the quote was priced with, or the engine refuses it.
          ...(timedWindow ? { timedWindow: timedWindowFor(windowEnd, timedWindow) } : {}),
        },
      });
      await qc.invalidateQueries({ queryKey: ["account", account?.id] });
      track("booking_confirmed", { bookingId: b.id, priceCents: quote.breakdown.totalCents });
      router.replace(`/portal/bookings/${b.id}?new=1`);
    } catch (err) {
      setError(err instanceof ApiRequestError ? describeError(err) : String(err));
      if (err instanceof ApiRequestError && err.code === "slot_unavailable") {
        void slots.refetch();
        setSlot(null);
      }
      // The wallet moved under us — money spent on another booking in another tab, or a hold
      // we had not seen. Refetch it so the panel offers to take the difference instead of
      // leaving a dead Confirm button and a sentence about money.
      if (err instanceof ApiRequestError && err.code === "insufficient_funds") {
        void wallet.refetch();
      }
      // Somebody else took the last place in that hour between the quote and the confirm.
      if (err instanceof ApiRequestError && err.code === "window_unavailable") {
        void bands.refetch();
        setTimedWindow(null);
        setQuote(null);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!account) return null;
  // Closed: say so in place of a form the engine would refuse at the last step.
  if (catalog.data && !catalog.data.bookingIntake.open) {
    return (
      <div className="space-y-5">
        <header>
          <p className="eyebrow">{account.name}</p>
          <h1 className="page-title mt-1">New booking</h1>
        </header>
        <section className="panel p-5">
          <h2 className="section-title">Bookings are closed</h2>
          <p className="lede mt-1">{BOOKINGS_CLOSED_MESSAGE}</p>
          <Link href="/portal/shipments" className="btn btn-primary mt-4">
            See your deliveries
          </Link>
        </section>
      </div>
    );
  }
  const available = wallet.data?.availableCents ?? 0;
  const short = quote ? Math.max(0, quote.breakdown.totalCents - available) : 0;

  const service = catalog.data?.serviceLevels.find((x) => x.code === serviceLevel);
  const chosenSlot = slot
    ? (slots.data ?? []).find((x) => x.date === slot.date && x.windowKey === slot.windowKey)
    : null;
  const shown = problems.filter((p) => stepOf(p.field) <= tried);
  const canReview = Boolean(quote) && (!needsSlot || Boolean(slot));

  /** Step by step, but one form: going back keeps everything, and any edit re-prices. */
  async function next() {
    setError(null);
    if (step < 2) {
      setChecked(true);
      setTried((t) => Math.max(t, step));
      if (problemsFor(step).length > 0) return focusProblem(problemsFor(step)[0]!.field);
      setStep(step + 1);
    } else if (step === 2) {
      if (quote || (await getQuote())) setStep(3);
    } else if (step === 3) {
      if (!canReview) {
        setError("Pick the day and the time window for the delivery first.");
        return;
      }
      setStep(4);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{account.name}</p>
          <h1 className="page-title mt-1">Book a delivery</h1>
        </div>
        <div className="text-right text-sm">
          <span className="label-mini block">Available to spend</span>
          <span className="figure text-lg font-semibold">
            {wallet.data ? rands(available) : "…"}
          </span>
          {wallet.data?.billingMode === "postpaid" && (
            <span className="block text-xs text-muted">includes your credit limit</span>
          )}
        </div>
      </header>

      <Stepper
        step={step}
        onPick={(n) => {
          // Back is always allowed; forward only as far as the form can honestly go.
          if (n <= step || (n === 3 && quote) || (n === 4 && canReview)) setStep(n);
        }}
      />

      <div className="grid items-start gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-8">
          {step === 0 && (
            <>
              <section className="panel p-5">
                <h2 className="section-title">Choose your speed</h2>
                <p className="lede mt-1">Every delivery is same-day.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {catalog.data?.serviceLevels.map((s) => {
                    const chosen = serviceLevel === s.code;
                    return (
                      <label
                        key={s.code}
                        className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                          chosen ? "border-ink bg-canvas" : "border-line hover:border-[#D2D2D7]"
                        }`}
                      >
                        <input
                          type="radio"
                          className="sr-only"
                          checked={chosen}
                          onChange={() => {
                            setServiceLevel(s.code);
                            clearQuote();
                          }}
                        />
                        {/*
                        The name and nothing else. Three cards of prose is a wall of text at the
                        moment somebody is trying to pick one thing, and the difference between
                        these is a sentence they only need once.
                      */}
                        <span className="flex items-center gap-1.5 text-[15px] font-semibold">
                          {s.name}
                          <InfoHint label={`What ${s.name} means`}>
                            {s.description}
                            <span className="mt-1.5 block">
                              {s.requiresSlot
                                ? "You pick the day and the time slot."
                                : "You pick a window today, and we are on our way."}
                            </span>
                          </InfoHint>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>

              <section className="panel p-5">
                <h2 className="section-title mb-3">Options</h2>
                <div className="space-y-1">
                  <Check
                    label="Liability cover"
                    checked={opts.liabilityCover}
                    onChange={(v) => {
                      setOpts({ ...opts, liabilityCover: v });
                      clearQuote();
                    }}
                  />
                  {opts.liabilityCover && (
                    <Field
                      id="declaredValue"
                      label="Declared value (R)"
                      type="number"
                      error={problemAt("declaredValue")}
                      value={opts.declaredValue}
                      onChange={(v) => {
                        setOpts({ ...opts, declaredValue: v });
                        clearQuote();
                      }}
                      className="pb-1 pl-6"
                    />
                  )}
                  <Check
                    label="Early collection"
                    checked={opts.earlyCollection}
                    onChange={(v) => {
                      setOpts({ ...opts, earlyCollection: v });
                      clearQuote();
                    }}
                  />
                  <Check
                    label="Signature on delivery"
                    checked={opts.signatureOnDelivery}
                    onChange={(v) => {
                      setOpts({ ...opts, signatureOnDelivery: v });
                      clearQuote();
                    }}
                  />
                  <Check
                    label="Wedding venue"
                    checked={opts.weddingVenue}
                    onChange={(v) => {
                      setOpts({ ...opts, weddingVenue: v });
                      clearQuote();
                    }}
                  />
                </div>
              </section>

              {(bands.data ?? []).length > 0 && (
                <section className="panel p-5">
                  <h2 className="section-title">Pin it to an hour</h2>
                  <p className="lede mt-1">
                    Optional, and priced. Without one we collect and deliver inside the slot you
                    chose, which is the honest promise: a driver on a run has other stops on the
                    way.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(
                      [
                        ["delivery", "It must arrive by a time"],
                        ["collection", "It must be fetched at a time"],
                      ] as const
                    ).map(([end, label]) => (
                      <button
                        key={end}
                        type="button"
                        onClick={() => {
                          setWindowEnd(end);
                          setTimedWindow(null);
                          clearQuote();
                        }}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          windowEnd === end ? "border-ink bg-ink text-white" : "border-[#D2D2D7]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <WindowPicker
                    bands={bands.data ?? []}
                    value={timedWindow}
                    onChange={(w) => {
                      setTimedWindow(w);
                      clearQuote();
                    }}
                  />
                  <p className="mt-3 text-xs text-muted">
                    {windowEnd === "delivery"
                      ? "We will be at the door inside this hour. When we collect is ours to arrange."
                      : "We will be at the collection inside this hour. When it arrives depends on the run."}
                  </p>
                </section>
              )}
            </>
          )}

          {step === 1 && (
            <section className="panel p-5">
              <h2 className="section-title mb-3">Collection</h2>
              <AddressInput
                id="collection"
                label="Collect from"
                required
                error={problemAt("collection")}
                value={collection}
                onChange={(a) => {
                  setCollection(a);
                  clearQuote();
                }}
              />
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field
                  id="collectionName"
                  label="Contact name"
                  error={problemAt("collectionName")}
                  value={collectionName}
                  onChange={setCollectionName}
                  hint="Who the driver asks for."
                />
                <Field
                  id="collectionPhone"
                  label="Contact phone"
                  hint="Who the driver calls at collection."
                  error={problemAt("collectionPhone")}
                  value={collectionPhone}
                  onChange={setCollectionPhone}
                />
              </div>
              <Field
                label="Collection notes"
                optional
                value={collectionNotes}
                onChange={setCollectionNotes}
                className="mt-3"
                placeholder="Ring the bell at the side gate…"
              />
              <Field
                label="Your reference"
                optional
                value={customerReference}
                onChange={setCustomerReference}
                className="mt-3"
                placeholder="Your own order number"
                hint="Shown on your invoice and searchable in your shipment list."
              />
            </section>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="section-title">
                  {drops.length === 1 ? "Delivery" : `${drops.length} deliveries`}
                </h2>
                {drops.length < 20 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrops((ds) => [...ds, emptyDrop()]);
                      clearQuote();
                    }}
                    className="btn btn-secondary btn-sm"
                  >
                    + Add a drop
                  </button>
                )}
              </div>

              {drops.map((d, i) => (
                <section key={i} className="panel p-5">
                  <div className="flex items-center justify-between">
                    <p className="eyebrow">Drop {i + 1}</p>
                    {drops.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setDrops((ds) => ds.filter((_, j) => j !== i));
                          clearQuote();
                        }}
                        className="text-xs text-muted transition-colors hover:text-[#C13B73]"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="mt-3">
                    <AddressInput
                      id={`drop.${i}.address`}
                      label="Deliver to"
                      required
                      error={problemAt(`drop.${i}.address`)}
                      value={d.address}
                      onChange={(a) => {
                        setDrop(i, { address: a });
                        clearQuote();
                      }}
                    />
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Field
                      id={`drop.${i}.name`}
                      label="Recipient name"
                      error={problemAt(`drop.${i}.name`)}
                      value={d.name}
                      onChange={(v) => setDrop(i, { name: v })}
                    />
                    <Field
                      id={`drop.${i}.phone`}
                      label="Recipient phone"
                      error={problemAt(`drop.${i}.phone`)}
                      value={d.phone}
                      onChange={(v) => setDrop(i, { phone: v })}
                      hint="We message this number when the driver is on the way."
                    />
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Alternative number"
                      optional
                      value={d.altPhone}
                      onChange={(v) => setDrop(i, { altPhone: v })}
                      hint="Somebody else to try when nobody answers the door."
                    />
                    <Field
                      label="Recipient email"
                      optional
                      type="email"
                      value={d.email}
                      onChange={(v) => setDrop(i, { email: v })}
                    />
                  </div>

                  <div className="mt-4">
                    <div className="flex items-center justify-between">
                      <p className="field-label">
                        What is being sent
                        <RequiredMark />
                      </p>
                      {limits && d.parcels.length < limits.maxParcelLinesPerDrop && (
                        <button
                          type="button"
                          onClick={() => {
                            setDrop(i, { parcels: [...d.parcels, emptyParcel()] });
                            clearQuote();
                          }}
                          className="link-accent text-xs"
                        >
                          + Another parcel
                        </button>
                      )}
                    </div>

                    <div className="mt-2 space-y-2">
                      {d.parcels.map((parcel, j) => (
                        <div
                          key={j}
                          className="grid items-start gap-2 sm:grid-cols-[1fr_4.5rem_6rem_auto]"
                        >
                          <select
                            id={`drop.${i}.parcel.${j}`}
                            value={parcel.packageTypeId}
                            onChange={(e) => setParcel(i, j, { packageTypeId: e.target.value })}
                            aria-label="Package type"
                            aria-invalid={problemAt(`drop.${i}.parcel.${j}`) ? true : undefined}
                            className={`input ${problemAt(`drop.${i}.parcel.${j}`) ? "input-invalid" : ""}`}
                          >
                            <option value="">Select…</option>
                            {packageGroups.map((group) => (
                              <optgroup key={group.name} label={group.name}>
                                {group.items.map((pt) => (
                                  <option key={pt.id} value={pt.id}>
                                    {packageLabel(pt)}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={1}
                            value={String(parcel.quantity)}
                            onChange={(e) =>
                              setParcel(i, j, {
                                quantity: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            aria-label="Quantity"
                            title="How many"
                            className="input"
                          />
                          <input
                            type="number"
                            value={parcel.weightKg}
                            onChange={(e) => setParcel(i, j, { weightKg: e.target.value })}
                            aria-label="Weight in kilograms"
                            title="Weight in kg, if you know it"
                            placeholder="kg"
                            className="input"
                          />
                          {d.parcels.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setDrop(i, { parcels: d.parcels.filter((_, pi) => pi !== j) });
                                clearQuote();
                              }}
                              aria-label={`Remove parcel ${j + 1}`}
                              className="px-1 py-2 text-xs text-muted transition-colors hover:text-[#C13B73]"
                            >
                              ✕
                            </button>
                          ) : (
                            <span />
                          )}
                        </div>
                      ))}
                    </div>

                    {problemAt(`drop.${i}.parcels`) ? (
                      <span className="field-error">{problemAt(`drop.${i}.parcels`)}</span>
                    ) : (
                      limits && (
                        <span className="field-hint">
                          Up to {limits.maxParcelsPerDrop} parcels
                          {limits.maxWeightKgPerDrop != null
                            ? ` and ${limits.maxWeightKgPerDrop} kg`
                            : ""}{" "}
                          to one address. Leave the weight blank if you are not sure.
                        </span>
                      )
                    )}
                  </div>

                  <Field
                    label="Delivery instructions"
                    optional
                    value={d.instructions}
                    onChange={(v) => setDrop(i, { instructions: v })}
                    className="mt-3"
                    placeholder="Gate code, leave with reception…"
                  />
                </section>
              ))}
            </div>
          )}

          {step === 3 && (
            <>
              {!quote ? (
                <section className="panel p-5">
                  <h2 className="section-title">Something changed</h2>
                  <p className="lede mt-1">
                    An edit cleared the price. Price it again to pick a day and time.
                  </p>
                  <button
                    disabled={busy}
                    onClick={() => void getQuote()}
                    className="btn btn-primary mt-4"
                  >
                    {busy ? "Pricing…" : "Price it"}
                  </button>
                </section>
              ) : scheduled || slots.isLoading || slotsOffered ? (
                <section className="panel p-5" id="delivery-slot">
                  <h2 className="section-title">
                    {scheduled ? "Delivery slot" : "Today's collection window"}
                  </h2>
                  {!scheduled && (
                    <p className="lede mt-1">
                      On-demand is collected and delivered today, so today is the only day on offer.
                      Need another day? Pick a pre-scheduled service above.
                    </p>
                  )}
                  <SlotCalendar
                    slots={slots.data ?? []}
                    value={slot}
                    onChange={setSlot}
                    emptyMessage={
                      scheduled
                        ? "No delivery dates are open at the moment."
                        : "Nothing is left for today. Pick a pre-scheduled service above to book a day ahead."
                    }
                  />
                </section>
              ) : (
                <section className="panel p-5">
                  <h2 className="section-title">No window needed</h2>
                  <p className="lede mt-1">
                    Nothing is set up for today, so this one goes without a window. We are on our
                    way as soon as it is confirmed.
                  </p>
                </section>
              )}
            </>
          )}

          {step === 4 && quote && (
            <>
              <section className="panel">
                <div className="panel-head">
                  <h2 className="section-title">Check and confirm</h2>
                </div>
                <dl className="divide-y divide-black/[0.06] text-sm">
                  <Review label="Service" onEdit={() => setStep(0)}>
                    {service?.name ?? serviceLevel}
                    {timedWindow && (
                      <span className="block text-xs text-muted">
                        {windowEnd === "delivery" ? "Arrives" : "Collected"}{" "}
                        {clock(timedWindow.startMinute)} to {clock(timedWindow.endMinute)}
                      </span>
                    )}
                  </Review>
                  <Review label="Collect from" onEdit={() => setStep(1)}>
                    {collection?.formatted}
                    <span className="block text-xs text-muted">
                      {collectionName} · {collectionPhone}
                      {customerReference && ` · your ref ${customerReference}`}
                    </span>
                  </Review>
                  {drops.map((d, i) => (
                    <Review
                      key={i}
                      label={drops.length > 1 ? `Drop ${i + 1}` : "Deliver to"}
                      onEdit={() => setStep(2)}
                    >
                      {d.address?.formatted}
                      <span className="block text-xs text-muted">
                        {d.name} · {d.phone} · {d.parcels.reduce((n, x) => n + x.quantity, 0)}{" "}
                        parcel
                        {d.parcels.reduce((n, x) => n + x.quantity, 0) === 1 ? "" : "s"}
                      </span>
                    </Review>
                  ))}
                  <Review label="When" onEdit={() => setStep(3)}>
                    {slot
                      ? `${new Date(`${slot.date}T12:00:00`).toLocaleDateString("en-ZA", {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                        })}, ${chosenSlot?.label ?? slot.windowKey}`
                      : "Today, as soon as we can"}
                  </Review>
                </dl>
              </section>
              <section className="panel p-5">
                {paymentReturned && short > 0 && (
                  <p className="alert-info mb-3">
                    We have not seen your payment yet. It usually lands within a minute, this page
                    is watching for it.
                  </p>
                )}
                {short > 0 ? (
                  <PayShortfall
                    shortCents={short}
                    totalCents={quote.breakdown.totalCents}
                    availableCents={available}
                    returnTo={payReturnPath(quote.id, slot)}
                  />
                ) : (
                  <>
                    {paymentReturned && (
                      <p className="alert-success mb-3">
                        Payment received. Your booking is ready to confirm.
                      </p>
                    )}
                    <button
                      disabled={busy}
                      onClick={confirm}
                      className="btn w-full bg-brand-pink text-white hover:bg-ink"
                    >
                      {busy ? "Booking…" : `Confirm · ${rands(quote.breakdown.totalCents)}`}
                    </button>
                    {needsSlot && !slot && (
                      <p className="mt-2 text-xs text-[#C13B73]">
                        Pick a delivery date and time above first.
                      </p>
                    )}
                  </>
                )}
                <p className="mt-2 text-xs text-muted">
                  The amount is reserved from your wallet now and charged when delivered. Cancel
                  free of charge before collection.
                </p>
              </section>
            </>
          )}

          {error && <p className="alert-error">{error}</p>}

          <div className="flex items-center justify-between gap-3">
            {step > 0 ? (
              <button type="button" onClick={() => setStep(step - 1)} className="btn btn-secondary">
                Back
              </button>
            ) : (
              <span />
            )}
            {step < 4 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void next()}
                className="btn btn-primary"
              >
                {busy ? "Pricing…" : STEP_NEXT[step]}
              </button>
            )}
          </div>
        </div>

        {/* The summary and the price: in view the whole way through, not waiting at the end. */}
        <aside className="xl:col-span-4">
          <div className="space-y-4 xl:sticky xl:top-6">
            <section className="panel p-5">
              <h2 className="section-title">Your delivery</h2>
              <dl className="mt-3 space-y-2.5 text-sm">
                <SummaryRow label="Service" value={service?.name ?? "…"} />
                <SummaryRow
                  label="From"
                  value={collection?.suburb ?? collection?.formatted ?? "Not chosen yet"}
                  muted={!collection}
                />
                <SummaryRow
                  label={drops.length > 1 ? `${drops.length} drops` : "To"}
                  value={
                    drops
                      .map((d) => d.address?.suburb ?? d.address?.formatted)
                      .filter(Boolean)
                      .join(", ") || "Not chosen yet"
                  }
                  muted={!drops.some((d) => d.address)}
                />
                {slot && (
                  <SummaryRow
                    label="When"
                    value={`${new Date(`${slot.date}T12:00:00`).toLocaleDateString("en-ZA", {
                      day: "numeric",
                      month: "short",
                    })}, ${chosenSlot?.label ?? slot.windowKey}`}
                  />
                )}
              </dl>
              <div className="mt-4 border-t border-black/[0.06] pt-4">
                {quote ? (
                  <>
                    <Breakdown figures b={quote.breakdown} />
                    {short > 0 && (
                      <p className="mt-3 text-xs text-[#8A5A12]">
                        {rands(short)} more than you have available. You can top up the difference
                        when you confirm.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted">
                    {addressesIn
                      ? "Priced when you continue from the deliveries step."
                      : "Add where it goes from and to, and we will price it."}
                  </p>
                )}
              </div>
              {checked && shown.length > 0 ? (
                <div className="alert-error mt-3">
                  <p className="font-medium">
                    {shown.length === 1
                      ? "One thing is missing:"
                      : `${shown.length} things are missing:`}
                  </p>
                  <ul className="mt-1.5 space-y-1">
                    {shown.map((p) => (
                      <li key={p.field}>
                        <button
                          type="button"
                          onClick={() => focusProblem(p.field)}
                          className="text-left underline decoration-[#E8A9C5] underline-offset-2 hover:decoration-[#C13B73]"
                        >
                          {p.message}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          </div>
        </aside>
      </div>
    </div>
  );
}

const STEPS = ["Speed", "Collection", "Deliveries", "When", "Confirm"] as const;
const STEP_NEXT = [
  "Continue to collection",
  "Continue to deliveries",
  "See the price",
  "Review and confirm",
] as const;

function Stepper({ step, onPick }: { step: number; onPick: (n: number) => void }) {
  return (
    <>
      {/* A phone has no room for five pills: say where they are and how far is left. */}
      <div className="sm:hidden">
        <p className="text-sm">
          <span className="text-muted">
            Step {step + 1} of {STEPS.length}
          </span>{" "}
          <span className="font-medium">{STEPS[step]}</span>
        </p>
        <div className="mt-2 grid grid-cols-5 gap-1" aria-hidden="true">
          {STEPS.map((label, i) => (
            <span
              key={label}
              className={`h-1 rounded-full ${i <= step ? "bg-brand-pink" : "bg-black/[0.08]"}`}
            />
          ))}
        </div>
      </div>
      <ol
        className="hidden flex-wrap items-center gap-x-1 gap-y-2 sm:flex"
        aria-label="Booking steps"
      >
        {STEPS.map((label, i) => {
          const done = i < step;
          const here = i === step;
          return (
            <li key={label} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onPick(i)}
                aria-current={here ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors ${
                  here ? "bg-white font-medium shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-medium ${
                    here
                      ? "bg-ink text-white"
                      : done
                        ? "bg-brand-pink text-white"
                        : "bg-black/[0.06] text-muted"
                  }`}
                  aria-hidden="true"
                >
                  {done ? "✓" : i + 1}
                </span>
                {label}
              </button>
              {i < STEPS.length - 1 && (
                <span className="h-px w-4 bg-black/[0.12] sm:w-6" aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

function SummaryRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className={`text-right ${muted ? "text-muted" : ""}`}>{value}</dd>
    </div>
  );
}

function Review({
  label,
  onEdit,
  children,
}: {
  label: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-3.5">
      <div className="min-w-0">
        <dt className="label-mini">{label}</dt>
        <dd className="mt-1">{children}</dd>
      </div>
      <button type="button" onClick={onEdit} className="link-quiet shrink-0 text-xs">
        Edit
      </button>
    </div>
  );
}

function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  className?: string;
  placeholder?: string;
  hint?: string;
  optional?: boolean;
  id?: string;
  /** What is wrong with it, once they have asked us to price the booking. */
  error?: string | null;
}) {
  return (
    <label className={`block ${props.className ?? ""}`}>
      <span className="field-label">
        {props.label}
        {props.optional ? (
          <span className="ml-1 normal-case text-[#AEAEB2]">optional</span>
        ) : (
          <RequiredMark />
        )}
      </span>
      <input
        id={props.id}
        type={props.type ?? "text"}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        aria-invalid={props.error ? true : undefined}
        className={`input mt-1 ${props.error ? "input-invalid" : ""}`}
      />
      {props.error ? (
        <span className="field-error">{props.error}</span>
      ) : (
        props.hint && <span className="field-hint">{props.hint}</span>
      )}
    </label>
  );
}

/**
 * The star next to a field we cannot do without.
 *
 * Marking the required ones rather than the optional ones is the wrong way round for most
 * forms — but this one is mostly required, and a customer scanning it wants to know what they
 * are obliged to fill in, not what they may skip. Both are marked, so neither is a guess.
 */
function RequiredMark() {
  return (
    <span className="ml-0.5 text-[#C13B73]" aria-hidden="true" title="Required">
      *
    </span>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="checkbox"
      />
      <span>{label}</span>
    </label>
  );
}

/** One end or the other, never both: an hour at each end is two promises, priced as one. */
function timedWindowFor(
  end: "delivery" | "collection",
  window: TimedWindow,
): { collection: TimedWindow | null; delivery: TimedWindow | null } {
  return end === "collection"
    ? { collection: window, delivery: null }
    : { collection: null, delivery: window };
}

/** The box, said the way somebody choosing one needs to hear it. */
function packageLabel(pt: PackageType): string {
  const size =
    pt.lengthCm && pt.widthCm && pt.heightCm
      ? `${pt.lengthCm}×${pt.widthCm}×${pt.heightCm} cm`
      : null;
  const weight = pt.maxWeightKg ? `≤ ${pt.maxWeightKg} kg` : null;
  const detail = [size, weight].filter(Boolean).join(", ");
  return detail ? `${pt.name} (${detail})` : pt.name;
}

/**
 * What a drop weighs, as well as we can know before anyone puts it on a scale.
 *
 * A customer who leaves the weight blank is not thereby exempt from the van, so an unweighed
 * parcel counts as what its package type says it holds. That is the same arithmetic the
 * engine does, and doing it here means the limit is a sentence under the field rather than a
 * rejection after they press the button.
 */
function dropWeightKg(drop: Drop, packageTypes: PackageType[]): number {
  return drop.parcels.reduce((total, parcel) => {
    const pt = packageTypes.find((t) => t.id === parcel.packageTypeId);
    const each = parcel.weightKg ? Number(parcel.weightKg) : (pt?.maxWeightKg ?? 0);
    return total + (Number.isFinite(each) ? each : 0) * parcel.quantity;
  }, 0);
}

/**
 * Where the payment gateway should put the customer down: this booking, as they left it.
 *
 * The quote holds the addresses, the parcels and the price; the slot is the one thing chosen
 * after it, so it travels in the URL beside it.
 */
function payReturnPath(quoteId: string, slot: { date: string; windowKey: string } | null): string {
  const q = new URLSearchParams({ quote: quoteId });
  if (slot) {
    q.set("slotDate", slot.date);
    q.set("slotWindow", slot.windowKey);
  }
  return `/portal/book?${q.toString()}`;
}

function describeError(err: ApiRequestError): string {
  if (err.code === "insufficient_funds")
    return `You are ${rands((err.error.details as { shortfallCents: number }).shortfallCents)} short for this booking. Pay the difference below and we will come straight back here.`;
  if (err.code === "slot_unavailable") return "That slot just filled up. Please pick another.";
  if (err.code === "validation_failed") {
    const issues = err.error.details as
      { path: (string | number)[]; message: string }[] | undefined;
    return issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ?? err.message;
  }
  return err.message;
}

/**
 * Pick an hour, or none.
 *
 * Full hours are shown and disabled rather than hidden: "10:00 is taken" is useful, and a
 * silently missing option reads as a bug. Choosing one re-prices, because it is a different
 * promise and it costs differently.
 */
function WindowPicker({
  bands,
  value,
  onChange,
}: {
  bands: PublicWindowBandAvailability[];
  value: TimedWindow | null;
  onChange: (w: TimedWindow | null) => void;
}) {
  const clock = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const chosen = (b: PublicWindowBandAvailability) =>
    value?.startMinute === b.startMinute && value?.endMinute === b.endMinute;

  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <button
        type="button"
        onClick={() => onChange(null)}
        className={`chip ${value === null ? "chip-info" : "chip-outline"}`}
      >
        Any time in my slot
      </button>
      {bands.map((b) => (
        <button
          key={b.startMinute}
          type="button"
          disabled={!b.bookable}
          onClick={() => onChange({ startMinute: b.startMinute, endMinute: b.endMinute })}
          title={
            b.bookable
              ? b.health === "limited"
                ? "Filling up"
                : "Good availability"
              : "fully booked"
          }
          className={`chip ${chosen(b) ? "chip-info" : "chip-outline"} ${
            b.bookable ? "" : "opacity-40"
          }`}
        >
          {clock(b.startMinute)}-{clock(b.endMinute)}
          {!b.bookable && " · full"}
        </button>
      ))}
    </div>
  );
}
