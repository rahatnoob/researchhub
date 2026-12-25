// =============================================================
// SETUP CHECKLIST (admins) — which live-site features are configured.
// It only checks whether each setting EXISTS; values are never shown.
// Each item points to the matching section of DEPLOY.md.
// =============================================================

import { setupChecklist } from "@/lib/config";
import { Card, cn } from "./ui";

export function SetupChecklist({ compact = false }: { compact?: boolean }) {
  const items = setupChecklist();
  const missing = items.filter((i) => !i.configured).length;
  return (
    <Card>
      <h2 className="font-semibold text-slate-900">Setup checklist</h2>
      <p className="mt-1 text-sm text-slate-600">
        {missing === 0 ? "Everything is configured." : `${missing} of ${items.length} features are not configured yet. They switch themselves off until then.`}
      </p>
      <ul className="mt-4 divide-y divide-slate-100" aria-label="Setup checklist">
        {items.map((item) => (
          <li key={item.key} aria-label={item.label} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">{item.label}</p>
              {!compact && <p className="text-xs text-slate-500">{item.note} See {item.docs}.</p>}
            </div>
            <span
              className={cn(
                "inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
                item.configured ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200",
              )}
            >
              {item.configured ? "Configured" : "Not configured"}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
