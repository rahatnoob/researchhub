// =============================================================
// ADMIN → SETTINGS  (admins only)
// The lab's name, logo, colour, who may register, and the editable
// lists (venue types, research areas), plus the deadline warning.
// =============================================================

import { requireRole } from "@/lib/auth";
import { getSettings, logoUrl } from "@/lib/settings";
import { emailMode } from "@/lib/config";
import { ActionForm } from "@/components/action-form";
import { SetupChecklist } from "@/components/setup-checklist";
import { SubmitButton } from "@/components/submit-button";
import { Card, PageHeader } from "@/components/ui";
import { sendTestEmail } from "./actions";
import { SettingsForm } from "./settings-form";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireRole("admin");
  const s = await getSettings();

  return (
    <>
      <PageHeader title="Settings" description="Make ResearchHub your lab's own." />
      <Card className="max-w-2xl">
        <SettingsForm
          settings={{
            labName: s.labName,
            labDescription: s.labDescription ?? "",
            accentColor: s.accentColor,
            registrationMode: s.registrationMode,
            allowedDomains: s.allowedDomains.join("\n"),
            venueTypes: s.venueTypes.join("\n"),
            researchAreas: s.researchAreas.join("\n"),
            deadlineWarningDays: String(s.deadlineWarningDays),
            weekStartsOn: String(s.weekStartsOn),
            logoUrl: logoUrl(s),
          }}
        />
      </Card>
      <div className="mt-6 max-w-2xl space-y-6">
        <SetupChecklist />
        <Card>
          <h2 className="font-semibold text-slate-900">Send test email</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            {emailMode() === "smtp"
              ? "Sends a short email to your own address, to check the email settings."
              : emailMode() === "outbox"
                ? "Email is in outbox mode (development): the test email is saved, not sent."
                : "Email is not configured, so nothing can be sent."}
          </p>
          <ActionForm action={sendTestEmail}>
            <SubmitButton variant="secondary" pendingText="Sending...">
              Send test email
            </SubmitButton>
          </ActionForm>
        </Card>
      </div>
      <p className="mt-6 max-w-2xl rounded-md bg-slate-100 px-4 py-3 text-sm text-slate-600">
        <strong className="font-medium text-slate-800">Fixed on purpose:</strong> task statuses (To do, In progress, In review, Done) and
        priorities (Low, Medium, High) can&apos;t be changed here, because the review workflow, the kanban board and the permission
        rules depend on them.
      </p>
    </>
  );
}
