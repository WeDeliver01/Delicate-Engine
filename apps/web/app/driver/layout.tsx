import type { Metadata, Viewport } from "next";

/**
 * The driver app, in a browser.
 *
 * The manifest and the Apple tags are what make "Add to Home Screen" give a driver an icon that
 * opens full-screen like an app. Not indexed: it is a work tool, not a page for customers.
 */
export const metadata: Metadata = {
  title: "Delicate Driver",
  description: "Your deliveries for the day.",
  manifest: "/driver.webmanifest",
  robots: { index: false, follow: false },
  icons: { apple: "/icons/driver-180.png" },
  appleWebApp: { capable: true, title: "Driver", statusBarStyle: "default" },
  // An iPhone turns anything that looks like a number into a call link, waybills included.
  formatDetection: { telephone: false, address: false, email: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the page reach the edges of a notched screen, so the safe-area insets mean something.
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

export default function DriverLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-surface">{children}</div>;
}
