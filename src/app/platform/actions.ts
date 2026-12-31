"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/auth";
import { emailMode } from "@/lib/config";
import { renderEmail, sendEmail } from "@/lib/email";
import type { FormState } from "@/lib/form-state";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/platform-settings";
import { countActiveTenantAdmins } from "@/lib/tenant-core";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";

export async function savePlatformSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const limit = await rateLimit("settings", `platform:${admin.id}`, admin.id);
  if (!limit.ok) return { message: limit.message };

  const multiTenantEnabled = String(formData.get("multiTenantEnabled") ?? "") === "true";
  const allowSelfServeWorkspaces = String(formData.get("allowSelfServeWorkspaces") ?? "") === "true";
  const rawPrimary = String(formData.get("primaryTenantId") ?? "").trim();
  const primaryTenantId = rawPrimary || null;

  if (!multiTenantEnabled && (!primaryTenantId || !(await countActiveTenantAdmins(primaryTenantId)))) {
    return { message: "Choose a primary workspace with an active admin." };
  }
  const old = await getPlatformSettings();
  const res = await updatePlatformSettings({
    multiTenantEnabled,
    allowSelfServeWorkspaces,
    primaryTenantId,
  });
  if (!res.ok) {
    return { message: "Choose an active primary workspace before enabling single-tenant mode." };
  }

  const changes: string[] = [];
  if (old.multiTenantEnabled !== res.settings.multiTenantEnabled) {
    changes.push(`mode: ${res.settings.multiTenantEnabled ? "multi-tenant" : "single-tenant"}`);
  }
  if (old.allowSelfServeWorkspaces !== res.settings.allowSelfServeWorkspaces) {
    changes.push(`self-serve creation: ${res.settings.allowSelfServeWorkspaces ? "enabled" : "disabled"}`);
  }
  if (old.primaryTenantId !== res.settings.primaryTenantId) {
    changes.push(`primary workspace: ${res.settings.primaryTenantId ?? "none"}`);
  }

  if (changes.length > 0) {
    await logSecurityEvent({
      tenantId: null,
      type: "platform_settings_changed",
      userId: admin.id,
      email: admin.email,
      detail: `Changed ${changes.join(", ")}`,
    });
  }

  revalidatePath("/", "layout");
  return { success: changes.length > 0 ? "Platform tenancy settings saved" : "Nothing changed" };
}

export async function sendPlatformTestEmail(): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const limit = await rateLimit("testEmail", admin.id, admin.id);
  if (!limit.ok) return { message: limit.message };
  if (emailMode() === "off") return { message: "Email is not configured. See the setup checklist." };
  const result = await sendEmail(
    await renderEmail({
      tenantName: "ResearchHub",
      to: admin.email,
      subject: "Test email",
      heading: "Your email settings work",
      paragraphs: ["This is a test email sent from the Platform Admin page."],
    }),
  );
  if (!result.ok) return { message: `Sending failed: ${result.error.slice(0, 200)}` };
  return {
    success: emailMode() === "outbox" ? `Saved to the outbox for ${admin.email}` : `Test email sent to ${admin.email}`,
  };
}
