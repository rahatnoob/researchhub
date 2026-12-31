"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { processInvites, type InviteRow } from "./actions";
import type { InviteRoleOption } from "./invite-member-form";

const DEFAULT_OPTIONS: InviteRoleOption[] = [
  { value: "researcher", label: "researcher" },
  { value: "supervisor", label: "supervisor" },
  { value: "admin", label: "admin" },
];

export function BulkInvites({
  slug,
  roleOptions = DEFAULT_OPTIONS,
}: {
  slug: string;
  roleOptions?: InviteRoleOption[];
}) {
  const [text, setText] = useState("");
  const [role, setRole] = useState(roleOptions[0]?.value ?? "researcher");
  const [rows, setRows] = useState<InviteRow[]>([]);
  const [pending, start] = useTransition();
  const ready = rows.filter((r) => r.ready || r.retry);
  const roleLabel = roleOptions.find((o) => o.value === role)?.label ?? role;

  function run(send: boolean) {
    start(async () => {
      const results = await processInvites(slug, send ? ready.map((r) => r.email).join("\n") : text, role, send);
      const byEmail = new Map(results.map((r) => [r.email, r]));
      setRows(send ? rows.map((r) => (r.ready || r.retry ? (byEmail.get(r.email) ?? r) : r)) : results);
    });
  }
  return (
    <details className="border-t border-slate-200 pt-3 text-sm">
      <summary className="cursor-pointer font-medium text-indigo-700">Invite multiple people</summary>
      <fieldset disabled={pending} className="mt-3 grid gap-3">
        <label>
          Paste up to 30 email addresses, separated by commas or lines
          <textarea
            aria-label="Email addresses"
            value={text}
            maxLength={10000}
            className="mt-1 block w-full rounded border p-2"
            onChange={(e) => {
              setText(e.target.value);
              setRows([]);
            }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Invitation role"
            className="rounded border p-2"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setRows([]);
            }}
          >
            {roleOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <Button variant="secondary" onClick={() => run(false)}>
            Preview invitations
          </Button>
          {ready.length > 0 && (
            <Button onClick={() => run(true)}>
              {ready[0].retry ? "Retry failed" : "Invite"} {ready.length} as {roleLabel}
            </Button>
          )}
        </div>
        <ul aria-live="polite" className="divide-y divide-slate-100">
          {pending ? (
            <li>Processing invitations…</li>
          ) : (
            rows.map((r, i) => (
              <li className="py-1" key={i}>
                {r.email} · {roleLabel} · {r.status}
              </li>
            ))
          )}
        </ul>
      </fieldset>
    </details>
  );
}
