"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { isInstalled, phone, type Phone } from "@/lib/driver/platform";
import { Card } from "./ui";

const DISMISSED = "delicate.driver.installHint";

/** Said once, on a phone, to somebody who has not done it. */
export function InstallHint() {
  const [show, setShow] = useState<Phone | null>(null);
  useEffect(() => {
    try {
      const which = phone();
      if (which !== "other" && !isInstalled() && !window.localStorage.getItem(DISMISSED))
        setShow(which);
    } catch {
      /* no storage, so a dismissal could not be remembered: better never shown than always */
    }
  }, []);
  if (!show) return null;
  return (
    <Card className="flex items-start gap-3">
      <div className="flex-1">
        <h2 className="font-semibold text-ink">Put this on your home screen</h2>
        <p className="mt-1 text-sm text-muted">
          {show === "ios"
            ? "In Safari, tap the Share button, then Add to Home Screen. It opens full-screen like an app. You sign in once more the first time."
            : "In Chrome, open the menu at the top right, then tap Add to Home screen. It opens full-screen like an app."}
        </p>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center text-muted"
        onClick={() => {
          window.localStorage.setItem(DISMISSED, "1");
          setShow(null);
        }}
      >
        <X className="h-5 w-5" aria-hidden />
      </button>
    </Card>
  );
}
