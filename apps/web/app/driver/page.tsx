import { Suspense } from "react";
import { DriverApp, Waiting } from "@/components/driver/driver-app";

export default function DriverPage() {
  return (
    <Suspense fallback={<Waiting>Loading your day…</Waiting>}>
      <DriverApp />
    </Suspense>
  );
}
