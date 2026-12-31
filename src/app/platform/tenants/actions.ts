"use server";

import { revalidatePath } from "next/cache";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { notifications, securityEvents, tenantAliases, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { getPlatformSettings, resolvePrimaryTenant } from "@/lib/platform-settings";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { removeFolder } from "@/lib/storage";
import { assignMembership, countActiveTenantAdmins, createTenantWithAdmin, TenantSlugSchema } from "@/lib/tenant-core";
import { isValidTimezone } from "@/lib/timezones";

const CreateTenantSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  slug: TenantSlugSchema,
  description: z.string().trim().max(200),
  adminEmail: z.union([z.email("Enter a valid email address").max(254).trim().toLowerCase(), z.literal("")]),
});

const UpdateTenantSchema = z.object({
  tenantId: z.string().min(1).max(100),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  slug: TenantSlugSchema,
  description: z.string().trim().max(200),
  timezone: z.string().trim().refine(isValidTimezone, "Choose a valid IANA timezone"),
});

export async function createPlatformTenant(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const settings = await getPlatformSettings();
  if (!settings.multiTenantEnabled) {
    return { message: "Re-enable multi-tenant mode on Platform overview before creating another workspace." };
  }
  const values = {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
    adminEmail: String(formData.get("adminEmail") ?? ""),
  };
  const parsed = CreateTenantSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  let creatorId = admin.id;
  if (parsed.data.adminEmail) {
    const [target] = await db
      .select({ id: users.id, disabled: users.disabled })
      .from(users)
      .where(eq(users.email, parsed.data.adminEmail));
    if (!target || target.disabled) {
      return { errors: { adminEmail: ["No active user account uses that email address"] }, values };
    }
    creatorId = target.id;
  }

  const res = await createTenantWithAdmin({
    name: parsed.data.name,
    slug: parsed.data.slug,
    description: parsed.data.description || null,
    creatorId,
  });
  if (!res.ok) {
    return {
      errors: { slug: [res.reason === "slug_taken" ? "That workspace URL is already taken" : "Choose a valid slug"] },
      values,
    };
  }

  await logSecurityEvent({
    tenantId: res.tenant.id,
    type: "tenant_created",
    userId: admin.id,
    email: admin.email,
    detail: `Platform created workspace ${res.tenant.slug}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  return { success: `Workspace "${res.tenant.name}" created` };
}

export async function updatePlatformTenant(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const limit = await rateLimit("settings", `platform:${admin.id}`, admin.id);
  if (!limit.ok) return { message: limit.message };

  const values = {
    tenantId: String(formData.get("tenantId") ?? ""),
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? "")
      .trim()
      .toLowerCase(),
    description: String(formData.get("description") ?? ""),
    timezone: String(formData.get("timezone") ?? "Asia/Dhaka"),
  };
  const parsed = UpdateTenantSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  const [existing] = await db.select().from(tenants).where(eq(tenants.id, parsed.data.tenantId));
  if (!existing) return { message: "Workspace not found." };

  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(tenants).where(eq(tenants.id, existing.id));
    if (!current || current.slug !== existing.slug) return false;
    if (parsed.data.slug !== existing.slug) {
      const [taken] = await tx.select().from(tenants).where(eq(tenants.slug, parsed.data.slug));
      const [reserved] = await tx.select().from(tenantAliases).where(eq(tenantAliases.slug, parsed.data.slug));
      if (taken || (reserved && reserved.tenantId !== existing.id)) return false;
      if (reserved) await tx.delete(tenantAliases).where(eq(tenantAliases.slug, parsed.data.slug));
      await tx.insert(tenantAliases).values({ slug: existing.slug, tenantId: existing.id });
    }
    await tx
      .update(tenants)
      .set({
        name: parsed.data.name,
        slug: parsed.data.slug,
        description: parsed.data.description || null,
        timezone: parsed.data.timezone,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, existing.id));
    return true;
  });
  if (!updated) return { errors: { slug: ["That workspace URL is already taken or reserved"] }, values };

  await logSecurityEvent({
    tenantId: existing.id,
    type: "tenant_updated",
    userId: admin.id,
    email: admin.email,
    detail: `Updated workspace ${existing.slug}${parsed.data.slug !== existing.slug ? ` → ${parsed.data.slug}` : ""}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  revalidatePath("/workspaces");
  revalidatePath(`/t/${existing.slug}`, "layout");
  revalidatePath(`/t/${parsed.data.slug}`, "layout");
  return { success: `Updated "${parsed.data.name}"` };
}

export async function assignTenantAdmin(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  const email = z.email("Enter a valid email address").max(254).trim().toLowerCase().safeParse(formData.get("email"));
  if (!tenantId.success) return { message: "Invalid workspace." };
  if (!email.success) return { errors: { email: ["Enter a valid email address"] } };

  const [[tenant], [target]] = await Promise.all([
    db.select({ id: tenants.id, slug: tenants.slug, name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId.data)),
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        disabled: users.disabled,
        designation: users.designation,
        department: users.department,
      })
      .from(users)
      .where(eq(users.email, email.data)),
  ]);
  if (!tenant) return { message: "Workspace not found." };
  if (!target || target.disabled) {
    return { errors: { email: ["No active user account uses that email address"] } };
  }

  const message = await assignMembership(tenant.id, target.id, "admin", {
    provision: true,
    restore: formData.get("restore") === "on",
    allowSuspended: true,
  });
  if (message) return { message };

  await logSecurityEvent({
    tenantId: tenant.id,
    type: "role_changed",
    userId: admin.id,
    email: target.email,
    detail: `Platform assigned ${target.email} as admin in ${tenant.slug}`,
  });

  revalidatePath("/platform/tenants");
  revalidatePath("/platform/users");
  revalidatePath(`/t/${tenant.slug}/admin/users`);
  return { success: `${target.name} is now an admin in ${tenant.name}` };
}

export async function setTenantStatus(formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  const status = z.enum(["active", "suspended"]).safeParse(formData.get("status"));
  if (!tenantId.success || !status.success) return { message: "Invalid request." };

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId.data));
  if (!target) return { message: "Workspace not found." };
  if (target.status === status.data) return { success: "Status unchanged" };

  if (status.data === "active" && !(await countActiveTenantAdmins(target.id))) {
    return { message: "Assign an active admin under Edit before reactivating this workspace." };
  }
  if (status.data === "suspended") {
    const [settings, [activeCount]] = await Promise.all([
      getPlatformSettings(),
      db.select({ n: count() }).from(tenants).where(eq(tenants.status, "active")),
    ]);
    if (!settings.multiTenantEnabled) {
      const primary = await resolvePrimaryTenant(settings);
      if (primary?.id === target.id) {
        return {
          message:
            "Cannot suspend the primary workspace while single-tenant mode is active. Switch to multi-tenant mode or choose another primary workspace first.",
        };
      }
    }
    if (activeCount.n <= 1) {
      return { message: "Cannot suspend the last active workspace. Create or reactivate another workspace first." };
    }
  }

  await db.update(tenants).set({ status: status.data, updatedAt: new Date() }).where(eq(tenants.id, target.id));

  await logSecurityEvent({
    tenantId: target.id,
    type: status.data === "suspended" ? "tenant_suspended" : "tenant_reactivated",
    userId: admin.id,
    email: admin.email,
    detail: `Workspace ${target.slug} set to ${status.data}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  revalidatePath("/workspaces");
  return { success: `${target.slug} is now ${status.data}` };
}

export async function deletePlatformTenant(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  const confirmSlug = String(formData.get("confirmSlug") ?? "")
    .trim()
    .toLowerCase();
  if (!tenantId.success) return { message: "Invalid workspace." };

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId.data));
  if (!target) return { message: "Workspace not found." };
  if (confirmSlug !== target.slug) {
    return { errors: { confirmSlug: [`Type "${target.slug}" to confirm permanent deletion`] } };
  }

  const [settings, [activeCount]] = await Promise.all([
    getPlatformSettings(),
    db.select({ n: count() }).from(tenants).where(eq(tenants.status, "active")),
  ]);
  if (!settings.multiTenantEnabled) {
    const primary = await resolvePrimaryTenant(settings);
    if (primary?.id === target.id) {
      return { message: "Cannot delete the primary workspace while single-tenant mode is active." };
    }
  }
  if (target.status === "active" && activeCount.n <= 1) {
    return { message: "Cannot delete the last active workspace." };
  }

  await db.transaction(async (tx) => {
    // notifications.tenant_id and security_events.tenant_id were created with
    // ON DELETE NO ACTION in the initial multi-tenant migration; clear them
    // explicitly (preserving security audit history with tenantId = null).
    await tx.delete(notifications).where(eq(notifications.tenantId, target.id));
    await tx.update(securityEvents).set({ tenantId: null }).where(eq(securityEvents.tenantId, target.id));
    await tx.delete(tenants).where(eq(tenants.id, target.id));
  });
  try {
    await removeFolder(`tenants/${target.id}`);
  } catch {
    // Best-effort storage cleanup — DB row is already deleted
  }

  await logSecurityEvent({
    tenantId: null,
    type: "tenant_deleted",
    userId: admin.id,
    email: admin.email,
    detail: `Deleted workspace ${target.name} (${target.slug})`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  revalidatePath("/workspaces");
  return { success: `Deleted workspace "${target.name}"` };
}
