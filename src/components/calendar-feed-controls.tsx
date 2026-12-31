// Per-tenant private .ics calendar feed controls (used on /t/[slug]/calendar).
"use client";

import { useActionState, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import type { FormState } from "@/lib/form-state";

export type CalendarFeedState = (FormState & { url?: string }) | undefined;

export function CalendarFeedControls({
  tenantSlug,
  active,
  createAction,
  revokeAction,
}: {
  tenantSlug: string;
  active: boolean;
  createAction: (prev: CalendarFeedState, formData: FormData) => Promise<CalendarFeedState>;
  revokeAction: (prev: CalendarFeedState, formData: FormData) => Promise<CalendarFeedState>;
}) {
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  const [created, runCreate, creating] = useActionState<CalendarFeedState, FormData>(
    async (prev, fd) => {
      const next = await createAction(prev, fd);
      if (next?.url) setShownUrl(next.url);
      return next;
    },
    undefined,
  );
  const [revoked, runRevoke, revoking] = useActionState<CalendarFeedState, FormData>(
    async (prev, fd) => {
      const next = await revokeAction(prev, fd);
      if (next?.success) setShownUrl(null);
      return next;
    },
    undefined,
  );
  useResultToast(created, { inlineErrors: true });
  useResultToast(revoked, { inlineErrors: true });

  const hasActive = active || !!shownUrl;

  return (
    <div className="space-y-3">
      {shownUrl && (
        <div>
          <label htmlFor="calendar-url" className="text-sm font-medium text-slate-700">
            Your calendar link (shown only now: copy it)
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              id="calendar-url"
              readOnly
              value={shownUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
            />
            <CopyButton text={shownUrl} label="Copy link" />
          </div>
        </div>
      )}
      <FormMessage error={created?.message ?? revoked?.message} />
      <div className="flex flex-wrap gap-2">
        <form action={runCreate}>
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <Button type="submit" variant="secondary" disabled={creating}>
            {hasActive ? "Make a new link" : "Make my calendar link"}
          </Button>
        </form>
        {hasActive && (
          <form action={runRevoke}>
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <Button type="submit" variant="secondary" disabled={revoking} className="text-rose-700">
              Turn off the link
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
