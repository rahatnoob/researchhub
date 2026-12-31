"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { getPlatformSettings } from "@/lib/platform-settings";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { createTenantWithAdmin, TenantSlugSchema } from "@/lib/tenant-core";
import { BOT_CHECK_MESSAGE, verifyTurnstile } from "@/lib/turnstile";

const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80, "Keep the name under 80 characters"),
  slug: TenantSlugSchema,
  description: z.string().trim().max(200, "Keep the description under 200 characters"),
});

export async function createWorkspace(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const settings = await getPlatformSettings();
  const values = {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
  };
  if (!settings.multiTenantEnabled) {
    return { message: "Workspace creation is disabled in single-tenant mode.", values };
  }
  if (!settings.allowSelfServeWorkspaces) {
    return { message: "Self-serve workspace creation is disabled by the platform administrator.", values };
  }

  if (!(await verifyTurnstile(formData))) return { message: BOT_CHECK_MESSAGE, values };

  const parsed = CreateWorkspaceSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }

  const limit = await rateLimit("createTenant", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };

  const res = await createTenantWithAdmin({
    name: parsed.data.name,
    slug: parsed.data.slug,
    description: parsed.data.description || null,
    creatorId: user.id,
    designation: user.designation,
  });

  if (!res.ok) {
    return {
      errors: {
        slug: [res.reason === "slug_taken" ? "That workspace URL is already taken" : "Choose a valid workspace URL"],
      },
      values,
    };
  }

  await logSecurityEvent({
    tenantId: res.tenant.id,
    type: "tenant_created",
    userId: user.id,
    email: user.email,
    detail: `Created workspace ${res.tenant.slug}`,
  });

  (await cookies()).set("last-tenant", res.tenant.slug, {
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
  });

  redirect(`/t/${res.tenant.slug}/dashboard`);
}
