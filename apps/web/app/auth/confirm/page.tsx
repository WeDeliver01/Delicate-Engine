"use client";

import { Suspense, useEffect, useState } from "react";
import type { EmailOtpType } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { AuthShell, safeNext } from "@/components/auth/auth-ui";
import { track } from "@/lib/telemetry";

/**
 * Completes a sign-up confirmation, password reset, email change or resend, then forwards to
 * wherever `next` says.
 *
 * Three link shapes arrive here, because which one is sent is decided by a template pasted
 * into the Supabase dashboard rather than by anything in this repo:
 *
 *   ?token_hash=…&type=…   what our own templates emit (`supabase:templates`). Checked
 *                          against Supabase directly, with nothing needed from the browser
 *                          that started the flow — so the link opens in whichever browser or
 *                          mail app the customer actually taps it in, which is usually not
 *                          the one they asked from.
 *   ?code=…                what the stock `{{ .ConfirmationURL }}` produces on a PKCE
 *                          project. It only completes in the browser that asked, because the
 *                          verifier is a cookie on this origin, but it is accepted anyway:
 *                          a project still on the stock templates should limp, not die.
 *   #access_token=…        the implicit form, already swallowed by the client before this
 *                          runs (detectSessionInUrl). Nothing left to do but notice the
 *                          session and move on.
 *
 * OAuth still goes through /auth/callback: a code exchange is fine there, because the whole
 * redirect stays inside one browser anyway.
 */
export default function AuthConfirmPage() {
  return (
    <Suspense>
      <Confirm />
    </Suspense>
  );
}

function Confirm() {
  const router = useRouter();
  const params = useSearchParams();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const supabase = getSupabase();
    const tokenHash = params.get("token_hash");
    const type = params.get("type") as EmailOtpType | null;
    const code = params.get("code");
    const next = safeNext(params.get("next"));

    if (!supabase) {
      router.replace("/login");
      return;
    }

    const forward = () => {
      // `email` is the same confirmation as `signup`, under the name the stock template uses.
      if (type === "signup" || type === "email") {
        track("signup_completed", { method: "email_confirm" });
      }
      router.replace(next);
    };

    // The reason is for whoever reads the logs, not for the customer — see auth/callback for
    // why the raw provider message no longer reaches this screen.
    const giveUp = (what: string, message: string) => {
      console.error(`auth/confirm: ${what} failed:`, message);
      setFailed(true);
    };

    /*
      An expired or already-used link comes back as a query parameter rather than as a refusal
      to redirect, and carries no token at all — so read it before looking for one.
    */
    const rejected = params.get("error_description") ?? params.get("error");
    if (rejected) {
      giveUp("link", rejected);
      return;
    }

    if (tokenHash && type) {
      void supabase.auth
        .verifyOtp({ type, token_hash: tokenHash })
        .then(({ error }: { error: { message: string } | null }) => {
          if (error) giveUp("verifyOtp", error.message);
          else forward();
        });
      return;
    }

    if (code) {
      void supabase.auth
        .exchangeCodeForSession(code)
        .then(({ error }: { error: { message: string } | null }) => {
          if (error) giveUp("exchangeCodeForSession", error.message);
          else forward();
        });
      return;
    }

    /*
      Nothing in the query: either the implicit form, whose fragment the client consumed
      before this effect ran, or somebody opening this page by hand. A session tells the two
      apart, and a session is all the pages after this one need.
    */
    void supabase.auth.getSession().then(({ data }: { data: { session: unknown } }) => {
      if (data.session) forward();
      else router.replace("/login");
    });
  }, [params, router]);

  if (failed) {
    return (
      <AuthShell
        title="That link has expired"
        lede="Links like this are good for one use and a short while. Ask for a fresh one and open it again."
        footer={
          <Link href="/login" className="link-accent">
            Back to sign in
          </Link>
        }
      />
    );
  }

  return <AuthShell title="Signing you in" lede="One moment…" />;
}
