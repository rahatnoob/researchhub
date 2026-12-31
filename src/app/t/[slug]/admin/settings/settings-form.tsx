// The /admin/settings form. A client component so it can show field
// errors in place and report the result with a toast.
"use client";

import { useActionState, useState } from "react";
import { ACCENT_COLORS, REGISTRATION_MODES } from "@/db/schema";
import { Field, FormMessage, TextAreaField, cn, SelectField } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { saveSettings } from "./actions";

type Props = {
  tenantSlug: string;
  timezones: string[];
  settings: {
    labName: string;
    labDescription: string;
    accentColor: (typeof ACCENT_COLORS)[number];
    registrationMode: (typeof REGISTRATION_MODES)[number];
    allowedDomains: string;
    venueTypes: string;
    researchAreas: string;
    deadlineWarningDays: string;
    weekStartsOn: string;
    timezone: string;
    logoUrl: string | null;
  };
};

// The swatch colours (fixed Tailwind classes, so the CSS exists)
const SWATCH: Record<(typeof ACCENT_COLORS)[number], string> = {
  indigo: "bg-[oklch(51.1%_0.262_276.966)]",
  blue: "bg-blue-600",
  emerald: "bg-emerald-600",
  violet: "bg-violet-600",
  rose: "bg-rose-600",
  amber: "bg-amber-600",
};

const MODE_TEXT: Record<(typeof REGISTRATION_MODES)[number], { label: string; hint: string }> = {
  open: { label: "Open", hint: "Anyone with a ResearchHub account can join this workspace." },
  domains: { label: "Restricted to email domains", hint: "Only emails ending in one of the domains below (or invited members)." },
  invite: { label: "Invite only", hint: "Only emails with a pending workspace or group invite." },
};

export function SettingsForm({ tenantSlug, timezones, settings }: Props) {
  const [state, formAction] = useActionState(saveSettings, undefined);
  useResultToast(state, { inlineErrors: true });
  const v = { ...settings, ...state?.values };
  const e = state?.errors;
  const [mode, setMode] = useState(v.registrationMode);

  return (
    <form action={formAction} className="space-y-8">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <FormMessage error={state?.message} />

      <section className="space-y-4">
        <h2 className="font-semibold text-slate-900">Lab</h2>
        <Field label="Lab or department name" name="labName" required maxLength={80} defaultValue={v.labName} errors={e?.labName} hint="Shown in the sidebar, on the login page and in page titles." />
        <Field label="Short description (optional)" name="labDescription" maxLength={200} defaultValue={v.labDescription} errors={e?.labDescription} />
        <div>
          <span className="block text-sm font-medium text-slate-700">Logo</span>
          <div className="mt-1 flex flex-wrap items-center gap-4">
            {settings.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={settings.logoUrl} alt="Current logo" className="size-12 rounded-lg border border-slate-200 object-contain" />
            )}
            <Field
              label="Upload a new logo"
              name="logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              errors={e?.logo}
              hint="PNG, JPG or WebP, up to 1 MB. SVG isn't allowed."
              className="min-w-0 flex-1"
            />
          </div>
          {settings.logoUrl && (
            <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="removeLogo" className="rounded border-slate-300" /> Remove the logo
            </label>
          )}
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Accent colour</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {ACCENT_COLORS.map((c) => (
              <label key={c} className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm capitalize has-checked:border-indigo-600 has-checked:ring-1 has-checked:ring-indigo-600">
                <input type="radio" name="accentColor" value={c} defaultChecked={v.accentColor === c} className="sr-only" />
                <span aria-hidden className={cn("size-4 rounded-full", SWATCH[c])} />
                {c}
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="space-y-4">
        <h2 className="font-semibold text-slate-900">Registration</h2>
        <fieldset>
          <legend className="sr-only">Who can register</legend>
          <div className="space-y-2">
            {REGISTRATION_MODES.map((m) => (
              <label key={m} className="flex items-start gap-2 text-sm">
                <input type="radio" name="registrationMode" aria-label={MODE_TEXT[m].label} aria-describedby={`mode-help-${m}`} value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-0.5" />
                <span>
                  <span className="font-medium text-slate-900">{MODE_TEXT[m].label}</span>
                  <span id={`mode-help-${m}`} className="block text-slate-500">{MODE_TEXT[m].hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {mode === "domains" && (
          <TextAreaField
            label="Allowed email domains"
            name="allowedDomains"
            defaultValue={v.allowedDomains}
            errors={e?.allowedDomains}
            hint="One per line, e.g. university.edu"
          />
        )}
        {/* Keep the domain list when another mode is chosen */}
        {mode !== "domains" && <input type="hidden" name="allowedDomains" value={v.allowedDomains} />}
      </section>

      <section className="space-y-4">
        <h2 className="font-semibold text-slate-900">Lists</h2>
        <TextAreaField
          label="Venue types"
          name="venueTypes"
          rows={4}
          defaultValue={v.venueTypes}
          errors={e?.venueTypes}
          hint="One per line, e.g. journal, conference, workshop, book chapter. A type that venues use can't be removed."
        />
        <TextAreaField
          label="Research areas"
          name="researchAreas"
          rows={4}
          defaultValue={v.researchAreas}
          errors={e?.researchAreas}
          hint="One per line. Projects and papers can be tagged with one, and the lists can filter by it."
        />
        <Field
          label="Deadline warning (days)"
          name="deadlineWarningDays"
          type="number"
          min={1}
          max={365}
          defaultValue={v.deadlineWarningDays}
          errors={e?.deadlineWarningDays}
          hint='Deadlines closer than this show "N days left".'
          className="max-w-48"
        />
        <SelectField
          label="Week starts on"
          name="weekStartsOn"
          defaultValue={v.weekStartsOn}
          errors={e?.weekStartsOn}
          options={[
            { value: "6", label: "Saturday" },
            { value: "0", label: "Sunday" },
            { value: "1", label: "Monday" },
          ]}
          hint="The first column of the calendar."
          className="max-w-48"
        />
        <SelectField
          label="Timezone"
          name="timezone"
          defaultValue={v.timezone}
          errors={e?.timezone}
          options={timezones.map((tz) => ({ value: tz, label: tz }))}
          hint="Used for daily digest timing and workspace date formatting."
          className="max-w-xs"
        />
      </section>

      <SubmitButton pendingText="Saving...">Save settings</SubmitButton>
    </form>
  );
}
