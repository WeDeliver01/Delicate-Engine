"use client";

import { useState } from "react";
import { DataTable } from "@/components/data-table";
import { api } from "@/lib/api";

const STATUSES = ["", "pending", "processing", "delivered", "failed", "dead"];

interface OutboxRow {
  id: string;
  eventType: string;
  dedupeKey: string;
  status: string;
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
}

export default function AdminOutbox() {
  const [status, setStatus] = useState("");
  return (
    <DataTable<OutboxRow>
      eyebrow="Engine"
      title="Outbox"
      lede="Events waiting to be delivered to their handlers. A dead or failed event can be put back in the queue."
      headerActions={
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="input w-auto"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s || "All statuses"}
            </option>
          ))}
        </select>
      }
      path={`/v1/admin/outbox${status ? `?status=${status}` : ""}`}
      columns={[
        { key: "createdAt", label: "Created" },
        { key: "eventType", label: "Event" },
        { key: "dedupeKey", label: "Dedupe key" },
        { key: "status", label: "Status" },
        { key: "attempts", label: "Attempts" },
        {
          key: "lastError",
          label: "Last error",
          render: (r) => <span className="text-xs text-[#C13B73]">{r.lastError ?? "—"}</span>,
        },
      ]}
      actions={(row, refetch) =>
        row.status === "dead" || row.status === "failed" ? (
          <button
            onClick={async () => {
              await api(`/v1/admin/outbox/${row.id}/requeue`, { method: "POST" });
              refetch();
            }}
            className="btn btn-secondary btn-sm"
          >
            Requeue
          </button>
        ) : null
      }
    />
  );
}
