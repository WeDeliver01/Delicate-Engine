"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import type { DriverDay } from "@delicate/contracts";
import { BrandDots } from "@/components/ui";
import { signOut } from "@/lib/session";
import { useView } from "@/lib/driver/nav";
import { flush, openOutbox, useOutbox } from "@/lib/driver/outbox";
import { readSnapshot, saveSnapshot, type Snapshot } from "@/lib/driver/snapshot";
import { endTracking, sendPositions, setWorking } from "@/lib/driver/tracking";
import { keepOffline } from "@/lib/driver/offline";
import { DayView } from "./day-view";
import { DropView } from "./drop-view";
import { CollectionView } from "./collection-view";
import { FuelView } from "./fuel-view";
import { EarningsView } from "./earnings-view";
import { DRIVER_KEY, useDriverDay, useDriverMe } from "./use-day";
import { Action, Card, Screen } from "./ui";
import { say } from "./errors";

/**
 * The driver's whole app, in one page.
 *
 * Its own query client because the site's default is wrong here: by default a request made with no
 * signal is paused until there is some, silently. A driver's tap has to run regardless — running
 * is what writes it to the phone.
 */
export function DriverApp() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: "always", staleTime: 10_000, retry: 1 },
          mutations: { networkMode: "always" },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <header className="sticky top-0 z-10 border-b border-line bg-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2 px-4">
          <span className="font-display text-[17px] font-bold tracking-tight text-ink">
            Delicate Courier
          </span>
          <BrandDots />
          <span className="text-xs text-muted">Driver</span>
        </div>
      </header>
      <Gate />
    </QueryClientProvider>
  );
}

/** How long to wait for the engine before showing the day as it was last seen. */
const PATIENCE_MS = 4_000;

const unreachable = (status: number | undefined) =>
  status === 0 || (status !== undefined && status >= 500);

/** Who is this, and is there a day to show them. */
function Gate() {
  const router = useRouter();
  const me = useDriverMe();
  const day = useDriverDay(me.isSuccess);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  // Read after mounting: the server has no idea what is on this phone.
  useEffect(() => setSnapshot(readSnapshot()), []);

  useEffect(() => {
    if (me.data && day.data) saveSnapshot(me.data, day.data);
  }, [me.data, day.data]);

  const signedOut = me.error?.status === 401 || day.error?.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/login?next=/driver");
  }, [signedOut, router]);

  /*
    The engine's answer always wins. The saved day stands in only when the engine could not be
    reached, and only for the driver it belongs to -- on a shared phone the last person's list
    must not appear under the next one's name.

    Once it stands in, it stays until there is a real answer. Each new attempt clears the last
    one's error while it runs, and following the error alone would take the page, and whatever
    the driver was typing into it, away every twenty seconds.
  */
  const answered = me.isSuccess && day.isSuccess;
  const failedToReach = unreachable(me.error?.status) || unreachable(day.error?.status);
  const [cutOff, setCutOff] = useState(false);
  useEffect(() => {
    if (answered) return setCutOff(false);
    if (failedToReach) return setCutOff(true);
    const timer = setTimeout(() => setCutOff(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [answered, failedToReach]);
  const saved =
    cutOff && snapshot && (!me.data || me.data.driver.id === snapshot.me.driver.id)
      ? snapshot
      : null;
  const who = me.data ?? saved?.me;
  const today = day.data ?? saved?.day;

  if (signedOut) return <Waiting>Taking you to sign in…</Waiting>;
  if (me.error?.status === 403) return <NotADriver />;
  if (who && today) {
    const behind = cutOff || !!me.error || !!day.error;
    return (
      <Working
        me={who}
        day={today}
        staleSince={behind ? day.dataUpdatedAt || Date.parse(snapshot?.savedAt ?? "") : null}
      />
    );
  }
  const error = me.error ?? day.error;
  if (error) {
    return (
      <Screen>
        <Card>
          <h1 className="section-title">Could not load your day</h1>
          <p className="lede mb-4 mt-1">{say(error)}</p>
          <Action
            busy={me.isFetching || day.isFetching}
            onClick={() => {
              void me.refetch();
              if (me.data) void day.refetch();
            }}
          >
            Try again
          </Action>
        </Card>
      </Screen>
    );
  }
  return <Waiting>Loading your day…</Waiting>;
}

function Working({
  me,
  day,
  staleSince,
}: {
  me: Snapshot["me"];
  day: DriverDay;
  staleSince: number | null;
}) {
  const qc = useQueryClient();
  const view = useView();
  const outbox = useOutbox();
  const driverId = me.driver.id;
  const online = day.shift?.status === "open";
  const working = online || day.progress.all.outstanding > 0;

  useEffect(() => {
    setWorking(working);
  }, [working]);
  // Leaving the page for the rest of the site: stop, and let the screen go dark again.
  useEffect(() => () => setWorking(false), []);

  /*
    Work waiting on the phone goes out on a timer, when the signal returns, and when the driver
    comes back to the page: walking out of a basement is the moment it is worth trying again.
  */
  useEffect(() => {
    const send = async (everything: boolean) => {
      await sendPositions();
      if ((await flush(everything)) > 0) await qc.invalidateQueries({ queryKey: DRIVER_KEY });
    };
    void openOutbox(driverId).then(() => send(true));
    void keepOffline();
    const timer = setInterval(() => void send(false), 30_000);
    const onOnline = () => void send(true);
    const onVisible = () => {
      if (document.visibilityState === "visible") void send(true);
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [driverId, qc]);

  // A new screen starts at the top; the day comes back to where it was left.
  const dayScroll = useRef(0);
  const key = view.name === "drop" || view.name === "collection" ? view.id : view.name;
  useEffect(() => {
    if (view.name !== "day") {
      window.scrollTo(0, 0);
      return;
    }
    window.scrollTo(0, dayScroll.current);
    const remember = () => {
      dayScroll.current = window.scrollY;
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [view.name, key]);

  switch (view.name) {
    case "drop":
      return <DropView key={view.id} id={view.id} day={day} outbox={outbox} />;
    case "collection":
      return <CollectionView key={view.id} id={view.id} day={day} outbox={outbox} />;
    case "fuel":
      return <FuelView />;
    case "earnings":
      return <EarningsView me={me} />;
    case "day":
      return <DayView me={me} day={day} outbox={outbox} staleSince={staleSince} />;
  }
}

function NotADriver() {
  const router = useRouter();
  return (
    <Screen>
      <Card>
        <h1 className="section-title">This login is not set up as a driver</h1>
        <p className="lede mb-4 mt-1">
          Ask the office to add you as a driver with the same email address you signed in with, then
          try again. If you have more than one email, you may be signed in with the other one.
        </p>
        <div className="flex flex-col gap-3">
          <Action onClick={() => window.location.reload()}>Try again</Action>
          <Action
            variant="secondary"
            onClick={async () => {
              await endTracking();
              await signOut();
              router.replace("/login?next=/driver");
            }}
          >
            Sign in as someone else
          </Action>
        </div>
      </Card>
    </Screen>
  );
}

export function Waiting({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="px-4 py-24 text-center text-sm text-muted">
      {children}
    </p>
  );
}
