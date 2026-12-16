"use client";

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { photoDataUrl } from "@/lib/driver/photo";
import { say } from "./errors";

/**
 * Photographs, taken with the phone's own camera.
 *
 * A file input with `capture` rather than a viewfinder built into the page. It opens the real
 * camera, with its focus and flash, on iPhone and Android alike, and it needs no camera
 * permission for the site, which an iPhone would otherwise ask for again every visit.
 */
export function Photos({
  photos,
  onChange,
  max,
  label,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
  max: number;
  label: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange([...photos, await photoDataUrl(file)].slice(0, max));
    } catch (err) {
      setError(say(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {photos.length > 0 && (
        <ul className="mb-3 grid grid-cols-3 gap-2">
          {photos.map((url, i) => (
            <li key={`${i}-${url.length}`} className="relative">
              {/* A data URL made on this phone: there is nothing for an image optimiser to do. */}
              <img
                src={url}
                alt={`Photo ${i + 1}`}
                className="aspect-square w-full rounded-xl object-cover"
              />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => onChange(photos.filter((_, j) => j !== i))}
                className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink/80 text-white">
                  <X className="h-4 w-4" aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {photos.length < max && (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="btn btn-secondary min-h-[52px] w-full px-4 text-[15px]"
        >
          <Camera className="h-4 w-4" aria-hidden />
          {busy ? "One moment…" : photos.length === 0 ? label : "Add another photo"}
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so that taking the same picture twice still counts as a change.
          e.target.value = "";
          void add(file);
        }}
      />
      {error && <p className="alert-error mt-2">{error}</p>}
    </div>
  );
}
