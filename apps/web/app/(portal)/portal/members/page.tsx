"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AccountRole, Member } from "@delicate/contracts";
import { useMe } from "@/components/use-me";
import { api, ApiRequestError } from "@/lib/api";
import { PageHeader } from "@/components/ui";

export default function MembersPage() {
  const me = useMe();
  const qc = useQueryClient();
  const account = me.activeAccount;
  const key = ["account", account?.id, "members"];
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AccountRole>("customer_staff");
  const [error, setError] = useState<string | null>(null);

  const members = useQuery({
    queryKey: key,
    queryFn: () => api<Member[]>("/v1/account/members"),
    enabled: !!account,
  });

  const add = useMutation({
    mutationFn: () => api<Member>("/v1/account/members", { method: "POST", json: { email, role } }),
    onSuccess: () => {
      setEmail("");
      setError(null);
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (err) => setError(err instanceof ApiRequestError ? describe(err) : String(err)),
  });

  const remove = useMutation({
    mutationFn: (userId: string) =>
      api<void>(`/v1/account/members/${userId}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (err) => setError(err instanceof ApiRequestError ? describe(err) : String(err)),
  });

  if (!account) return null;
  // Staff who stepped in have no role here, so the page is read-only for them. Granting
  // somebody access to a customer's account is the customer's decision to make, not ours.
  const isOwner = account.role === "customer_owner";

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Team"
        lede={`The people who can book and pay on behalf of ${account.name}.`}
      />
      <section className="panel overflow-hidden">
        <ul className="divide-y divide-black/[0.05] text-sm">
          {members.data?.map((m) => (
            <li key={m.userId} className="flex items-center justify-between px-5 py-3.5">
              <div>
                <div className="font-medium">{m.fullName ?? m.email}</div>
                <div className="text-muted">{m.email}</div>
              </div>
              <div className="flex items-center gap-3">
                <span className="chip chip-neutral">
                  {m.role === "customer_owner" ? "Owner" : "Staff"}
                </span>
                {isOwner && (
                  <button
                    onClick={() => remove.mutate(m.userId)}
                    className="btn btn-ghost btn-sm text-[#C13B73]"
                  >
                    Remove
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {isOwner && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="panel p-6 text-sm"
        >
          <h2 className="section-title">Add a member</h2>
          <p className="mt-1 text-muted">
            They need to have signed in to the portal at least once.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@company.co.za"
              className="input flex-1"
              required
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AccountRole)}
              className="input w-auto"
            >
              <option value="customer_staff">Staff</option>
              <option value="customer_owner">Owner</option>
            </select>
            <button disabled={add.isPending} className="btn btn-primary">
              Add
            </button>
          </div>
          {error && <p className="mt-3 text-[#C13B73]">{error}</p>}
        </form>
      )}
    </div>
  );
}

function describe(err: ApiRequestError): string {
  const hint = (err.error.details as { hint?: string } | undefined)?.hint;
  return hint ? `${err.message}. ${hint}` : err.message;
}
