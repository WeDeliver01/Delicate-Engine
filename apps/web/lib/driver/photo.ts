"use client";

/**
 * A photograph small enough to send from the back of an estate.
 *
 * A phone camera hands over several megabytes. The engine reads at most one megabyte per
 * request, and a delivery may carry three pictures, so each has to come in under this: three of
 * them, plus a name and a note, still fit. 1280 pixels is comfortably enough to read a door
 * number or see a crushed corner.
 */
const MAX_CHARS = 290_000;
const EDGES = [1280, 1024, 800, 640];
const QUALITIES = [0.75, 0.6, 0.45];

export async function photoDataUrl(file: File): Promise<string> {
  const image = await decode(file);
  const canvas = document.createElement("canvas");
  try {
    for (const edge of EDGES) {
      const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) break;
      // Drawn from an <img>, which Safari and Chrome both turn the right way up first.
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const url = canvas.toDataURL("image/jpeg", quality);
        if (url.startsWith("data:image/jpeg") && url.length <= MAX_CHARS) return url;
      }
    }
  } finally {
    // Safari keeps a canvas's memory until its size is zero, and kills the page when it runs out.
    canvas.width = 0;
    canvas.height = 0;
  }
  throw new Error("That photo could not be prepared. Take it again.");
}

async function decode(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new Error("That photo could not be read. Take it again.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
