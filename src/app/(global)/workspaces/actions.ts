"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupInvites, tenantInvites } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { emailEnabled } from "@/lib/config";
import { notify } from "@/lib/notify";
import { acceptGroupInviteWithTenant, getTenantById, joinTenant } from "@/lib/tenant-core";

const IdSchema = z.string().min(1).max(100);

async function rememberTenant(slug: string) {
  (await cookies()).set("last-tenant", slug, {
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
  });
}

export async function acceptTenantInviteAction(formData: FormData) {
  const user = await requireUser();
  const parsed = IdSchema.safeParse(formData.get("inviteId"));
  if (!parsed.success) return { message: "Invalid invitation." };

  const [invite] = await db
    .select()
    .from(tenantInvites)
    .where(and(eq(tenantInvites.id, parsed.data), eq(tenantInvites.status, "pending")));
  if (!invite || invite.email.toLowerCase() !== user.email.toLowerCase()) {
    return { message: "That invitation was not found." };
  }
  if (invite.expiresAt && invite.expiresAt < new Date()) {
    return { message: "That invitation has expired." };
  }

  const tenant = await getTenantById(invite.tenantId);
  if (!tenant || tenant.status !== "active") {
    return { message: "This workspace is unavailable." };
  }

  const res = await joinTenant(tenant, user, { requireVerifiedEmail: emailEnabled(), workspaceOffer: invite.id });
  if (!res.ok) {
    const messages: Record<string, string> = {
      suspended: "This workspace is suspended.",
      multi_tenant_disabled: "This workspace is currently unavailable while single-tenant mode is active.",
      already_member: "You are already a member of this workspace.",
      membership_disabled: "Your access to this workspace is disabled. Contact its admin.",
      email_unverified: "Verify your email address before accepting invites.",
      invite_required: "A valid invitation is required.",
      domain_not_allowed: "Your email domain isn't allowed for this workspace.",
    };
    return { message: messages[res.reason] ?? "Could not join workspace." };
  }

  await rememberTenant(tenant.slug);
  revalidatePath("/workspaces");
  redirect(`/t/${tenant.slug}/dashboard`);
}

export async function declineTenantInviteAction(formData: FormData) {
  const user = await requireUser();
  const parsed = IdSchema.safeParse(formData.get("inviteId"));
  if (!parsed.success) return;

  await db
    .update(tenantInvites)
    .set({ status: "declined" })
    .where(
      and(
        eq(tenantInvites.id, parsed.data),
        eq(tenantInvites.email, user.email.toLowerCase()),
        eq(tenantInvites.status, "pending"),
      ),
    );
  revalidatePath("/workspaces");
}

export async function acceptGroupInviteAction(formData: FormData) {
  const user = await requireUser();
  const parsed = IdSchema.safeParse(formData.get("inviteId"));
  if (!parsed.success) return { message: "Invalid invitation." };

  const res = await acceptGroupInviteWithTenant(user, parsed.data, {
    requireVerifiedEmail: emailEnabled(),
    workspaceOffer: String(formData.get("workspaceOffer") ?? ""),
  });
  if (!res.ok) {
    const messages: Record<string, string> = {
      not_found: "That invitation was not found.",
      email_unverified: "Verify your email address before accepting invites.",
      tenant_suspended: "This workspace is suspended.",
      multi_tenant_disabled: "This workspace is currently unavailable while single-tenant mode is active.",
      membership_disabled: "Your access to this workspace is disabled. Contact its admin.",
    };
    return { message: messages[res.reason] ?? "Could not accept invitation." };
  }

  await notify({
    tenantId: res.tenant.id,
    tenantName: res.tenant.name,
    userIds: [res.group.supervisorId],
    message: `${user.name} joined ${res.group.name}`,
    link: `/t/${res.tenant.slug}/groups/${res.group.id}`,
    actorId: user.id,
  });

  await rememberTenant(res.tenant.slug);
  revalidatePath("/workspaces");
  redirect(`/t/${res.tenant.slug}/groups/${res.group.id}`);
}

export async function declineGroupInviteAction(formData: FormData) {
  const user = await requireUser();
  const parsed = IdSchema.safeParse(formData.get("inviteId"));
  if (!parsed.success) return;

  await db
    .update(groupInvites)
    .set({ status: "declined" })
    .where(
      and(
        eq(groupInvites.id, parsed.data),
        eq(groupInvites.email, user.email.toLowerCase()),
        eq(groupInvites.status, "pending"),
      ),
    );
  revalidatePath("/workspaces");
}
