"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { PageHeader } from "@/components/ui";

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Minimal cursor-paginated table over any `{ items, nextCursor }` endpoint. Enough for the
 * Phase 0 console; a proper design system replaces it later.
 */
export function DataTable<T extends { id?: string }>(props: {
  title: string;
  /** The small pink line above the title, usually the nav group. */
  eyebrow?: string;
  lede?: React.ReactNode;
  /** Buttons beside the page title. */
  headerActions?: React.ReactNode;
  path: string;
  columns: { key: string; label: string; render?: (row: T) => React.ReactNode }[];
  actions?: (row: T, refetch: () => void) => React.ReactNode;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const sep = props.path.includes("?") ? "&" : "?";
  const query = useQuery({
    queryKey: ["table", props.path, cursor ?? null],
    queryFn: () =>
      api<Page<T>>(`${props.path}${cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ""}`),
  });
  const page = cursors.length + 1;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={props.eyebrow}
        title={props.title}
        lede={props.lede}
        actions={props.headerActions}
      />
      <section className="panel overflow-hidden">
        {query.error ? (
          <p className="alert-error m-5">{String(query.error)}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  {props.columns.map((c) => (
                    <th key={c.key}>{c.label}</th>
                  ))}
                  {props.actions && <th />}
                </tr>
              </thead>
              <tbody>
                {query.data?.items.map((row, i) => (
                  <tr key={row.id ?? i}>
                    {props.columns.map((c) => (
                      <td key={c.key}>
                        {c.render
                          ? c.render(row)
                          : formatCell((row as Record<string, unknown>)[c.key])}
                      </td>
                    ))}
                    {props.actions && (
                      <td className="text-right">
                        {props.actions(row, () => void query.refetch())}
                      </td>
                    )}
                  </tr>
                ))}
                {query.isLoading &&
                  [0, 1, 2, 3, 4].map((r) => (
                    <tr key={`loading-${r}`} aria-hidden="true">
                      {props.columns.map((c, i) => (
                        <td key={c.key}>
                          <span
                            className="skeleton my-1"
                            style={{ width: `${[72, 48, 60, 36, 54][(r + i) % 5]}%` }}
                          />
                        </td>
                      ))}
                      {props.actions && <td />}
                    </tr>
                  ))}
                {query.data?.items.length === 0 && (
                  <tr>
                    <td colSpan={props.columns.length + 1} className="table-empty">
                      Nothing here yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] px-5 py-3 sm:px-6">
          <span className="text-xs text-muted">Page {page}</span>
          <div className="flex gap-2">
            <button
              disabled={cursors.length === 0}
              onClick={() => setCursors((c) => c.slice(0, -1))}
              className="btn btn-secondary btn-sm"
            >
              Previous
            </button>
            <button
              disabled={!query.data?.nextCursor}
              onClick={() => setCursors((c) => [...c, query.data!.nextCursor!])}
              className="btn btn-secondary btn-sm"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v))
    return new Date(v).toLocaleString("en-ZA");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
