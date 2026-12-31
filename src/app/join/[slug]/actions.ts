"use server";

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { emailEnabled } from "@/lib/config";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { getTenantBySlug, joinTenant } from "@/lib/tenant-core";

export async function joinWorkspaceAction(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const limit = await rateLimit("joinTenant", user.id, user.id, { tenantId: tenant.id });
  if (!limit.ok) return { message: limit.message };

  const res = await joinTenant(tenant, user, { requireVerifiedEmail: emailEnabled() });
  if (!res.ok) {
    if (res.reason === "already_member") {
      redirect(`/t/${tenant.slug}/dashboard`);
    }
    const messages: Record<string, string> = {
      suspended: "This workspace is currently suspended.",
      multi_tenant_disabled: "This workspace is currently unavailable because single-tenant mode is enabled.",
      membership_disabled: "Your access to this workspace is disabled. Contact its admin.",
      email_unverified: "Verify your email address before joining.",
      invite_required: "This workspace is invite-only.",
      domain_not_allowed: "Your email domain isn't allowed for this workspace.",
    };
    return { message: messages[res.reason] ?? "You can't join this workspace right now." };
  }

  (await cookies()).set("last-tenant", tenant.slug, {
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
  });
  redirect(`/t/${tenant.slug}/dashboard`);
}
