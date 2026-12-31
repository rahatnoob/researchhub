// =============================================================
// REFERENCE LIBRARY ACTIONS — tenant-scoped.
// Every action checks, on the server:
//   add / import / DOI  → can view the group in this tenant
//   edit / delete       → added it, or manages the group
//   attach to a project → manager or project member; to a paper → its
//                         authors or managers; the reference must be in
//                         the SAME group's library in the SAME tenant
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { REFERENCE_TYPES, libraryReferences, projectReferences, submissionReferences } from "@/db/schema";
import { cleanCitationKey, makeCitationKey, normalizeDoi, parseBibtex, MAX_BIB_BYTES } from "@/lib/bibtex";
import { lookupDoi } from "@/lib/crossref";
import type { FormState } from "@/lib/form-state";
import { getTenantLibraryAccess, getTenantReferenceAccess } from "@/lib/library";
import { getTenantProjectAccess } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";
import { getTenantSubmissionAccess } from "@/lib/submissions";
import { requireTenantAccess } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant-core";

const optional = (max: number, message: string) => z.string().trim().max(max, message).transform((v) => v || null);
const RefFields = z.object({
  citationKey: z
    .string()
    .trim()
    .max(100, "Keep the key under 100 characters")
    .regex(/^[A-Za-z0-9_:.\-]*$/, "Use letters, numbers and _ : . - only"),
  entryType: z.enum(REFERENCE_TYPES, "Choose a type"),
  title: z.string().trim().min(1, "Enter a title").max(500, "Keep the title under 500 characters"),
  authors: optional(2000, "Too long"),
  year: z
    .string()
    .trim()
    .refine((v) => !v || (/^\d{4}$/.test(v) && Number(v) >= 1000 && Number(v) <= 2100), "Enter a year like 2024")
    .transform((v) => (v ? Number(v) : null)),
  venue: optional(500, "Too long"),
  volume: optional(50, "Too long"),
  pages: optional(50, "Too long"),
  doi: z
    .string()
    .trim()
    .refine((v) => !v || normalizeDoi(v) !== null, "Enter a DOI like 10.1109/ACCESS.2020.2977007")
    .transform((v) => normalizeDoi(v)),
  url: z
    .string()
    .trim()
    .max(1000)
    .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Links must start with http:// or https://")
    .transform((v) => v || null),
});
const FIELD_NAMES = [
  "citationKey",
  "entryType",
  "title",
  "authors",
  "year",
  "venue",
  "volume",
  "pages",
  "doi",
  "url",
] as const;
const readFields = (formData: FormData) =>
  Object.fromEntries(FIELD_NAMES.map((n) => [n, String(formData.get(n) ?? "")])) as Record<
    (typeof FIELD_NAMES)[number],
    string
  >;

function refresh(basePath: string, groupId: string) {
  revalidatePath(`${basePath}/groups/${groupId}/library`);
  revalidatePath(`${basePath}/library`);
}

// A key nobody in this group uses yet: smith2024deep, smith2024deepa, …b
async function freeKey(tenantId: string, groupId: string, wanted: string) {
  const base = cleanCitationKey(wanted) || "ref";
  const rows = await db
    .select({ key: libraryReferences.citationKey })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, tenantId),
        eq(libraryReferences.groupId, groupId),
        sql`${libraryReferences.citationKey} like ${base.replace(/[%_\\]/g, "\\$&") + "%"} escape '\\'`,
      ),
    );
  const taken = new Set(rows.map((r) => r.key.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (const suffix of "abcdefghijklmnopqrstuvwxyz") {
    if (!taken.has(`${base}${suffix}`.toLowerCase())) return `${base}${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

async function findDuplicate(
  tenantId: string,
  groupId: string,
  key: string | null,
  doi: string | null,
  exceptId?: string,
) {
  const conditions = [
    key ? sql`lower(${libraryReferences.citationKey}) = ${key.toLowerCase()}` : undefined,
    doi ? sql`lower(${libraryReferences.doi}) = ${doi.toLowerCase()}` : undefined,
  ].filter(Boolean);
  if (!conditions.length) return null;
  const [dup] = await db
    .select({ id: libraryReferences.id, key: libraryReferences.citationKey, doi: libraryReferences.doi })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, tenantId),
        eq(libraryReferences.groupId, groupId),
        or(...conditions),
      ),
    );
  if (!dup || dup.id === exceptId) return null;
  return dup.doi && doi && dup.doi.toLowerCase() === doi.toLowerCase()
    ? `A reference with this DOI is already in the library (${dup.key}).`
    : `The key "${dup.key}" is already used in this library.`;
}

async function libraryFor(ctx: TenantContext, groupId: string) {
  const access = await getTenantLibraryAccess(ctx, groupId);
  if (!access?.canView) return null;
  return access;
}

// ---------------- ADD BY HAND ----------------
export async function addReference(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await libraryFor(ctx, String(formData.get("groupId") ?? ""));
  if (!access) return denyAccess(ctx.user, "add reference", ctx.tenant.id);
  const values = readFields(formData);
  const parsed = RefFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const key = d.citationKey || (await freeKey(ctx.tenant.id, access.group.id, makeCitationKey(d.authors, d.year, d.title)));
  const dup = await findDuplicate(ctx.tenant.id, access.group.id, key, d.doi);
  if (dup) return { message: dup, values };
  await db.insert(libraryReferences).values({
    ...d,
    tenantId: ctx.tenant.id,
    citationKey: key,
    groupId: access.group.id,
    addedById: ctx.user.id,
  });
  refresh(ctx.basePath, access.group.id);
  return { success: `Added "${key}"` };
}

// ---------------- ADD BY DOI (Crossref) ----------------
export async function addByDoi(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await libraryFor(ctx, String(formData.get("groupId") ?? ""));
  if (!access) return denyAccess(ctx.user, "add reference by DOI", ctx.tenant.id);
  const values = { doi: String(formData.get("doi") ?? "").slice(0, 300) };
  const doi = normalizeDoi(values.doi);
  if (!doi) return { errors: { doi: ["Enter a DOI like 10.1109/ACCESS.2020.2977007"] }, values };
  const dup = await findDuplicate(ctx.tenant.id, access.group.id, null, doi);
  if (dup) return { message: dup, values };
  const limit = await rateLimit("doiLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };
  const found = await lookupDoi(doi);
  if (!found.ok) return { errors: { doi: [found.error] }, values };
  const r = found.result;
  const key = await freeKey(ctx.tenant.id, access.group.id, r.citationKey);
  await db.insert(libraryReferences).values({
    tenantId: ctx.tenant.id,
    groupId: access.group.id,
    citationKey: key,
    entryType: r.entryType,
    title: r.title,
    authors: r.authors,
    year: r.year,
    venue: r.venue,
    volume: r.volume,
    pages: r.pages,
    doi: r.doi,
    url: r.url,
    addedById: ctx.user.id,
  });
  refresh(ctx.basePath, access.group.id);
  return { success: `Added "${r.title}" (${key})` };
}

// ---------------- IMPORT .bib: preview, then import ----------------
export type ImportPreview = {
  error?: string;
  success?: string;
  entries?: { citationKey: string; title: string; year: number | null; authors: string | null; duplicate: string | null }[];
};

async function planImport(tenantId: string, groupId: string, text: string) {
  const parsed = parseBibtex(text);
  if (!parsed.ok) return { error: parsed.error } as const;
  const existing = await db
    .select({ key: libraryReferences.citationKey, doi: libraryReferences.doi })
    .from(libraryReferences)
    .where(and(eq(libraryReferences.tenantId, tenantId), eq(libraryReferences.groupId, groupId)));
  const keys = new Set(existing.map((e) => e.key.toLowerCase()));
  const dois = new Set(existing.filter((e) => e.doi).map((e) => e.doi!.toLowerCase()));
  const plan = parsed.entries.map((e) => {
    let duplicate: string | null = null;
    if (!e.citationKey) duplicate = "No citation key";
    else if (e.doi && dois.has(e.doi.toLowerCase())) duplicate = "Same DOI already in the library";
    else if (keys.has(e.citationKey.toLowerCase())) duplicate = "Key already in the library";
    if (!duplicate) {
      keys.add(e.citationKey.toLowerCase());
      if (e.doi) dois.add(e.doi.toLowerCase());
    }
    return { entry: e, duplicate };
  });
  return { plan } as const;
}

export async function previewBibtex(tenantSlug: string, groupId: string, text: string): Promise<ImportPreview> {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const access = await libraryFor(ctx, String(groupId));
  if (!access) return denyAccess(ctx.user, "import BibTeX", ctx.tenant.id);
  if (typeof text !== "string" || text.length > MAX_BIB_BYTES) return { error: "The file is bigger than 2 MB." };
  const limit = await rateLimit("bibImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const result = await planImport(ctx.tenant.id, access.group.id, text);
  if ("error" in result) return { error: result.error };
  return {
    entries: result.plan.map(({ entry, duplicate }) => ({
      citationKey: entry.citationKey,
      title: entry.title,
      year: entry.year,
      authors: entry.authors,
      duplicate,
    })),
  };
}

export async function importBibtex(tenantSlug: string, groupId: string, text: string): Promise<ImportPreview> {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const access = await libraryFor(ctx, String(groupId));
  if (!access) return denyAccess(ctx.user, "import BibTeX", ctx.tenant.id);
  if (typeof text !== "string" || text.length > MAX_BIB_BYTES) return { error: "The file is bigger than 2 MB." };
  const limit = await rateLimit("bibImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const result = await planImport(ctx.tenant.id, access.group.id, text);
  if ("error" in result) return { error: result.error };
  const fresh = result.plan.filter((p) => !p.duplicate).map((p) => p.entry);
  if (fresh.length) {
    await db.transaction(async (tx) => {
      for (let i = 0; i < fresh.length; i += 50) {
        await tx
          .insert(libraryReferences)
          .values(
            fresh.slice(i, i + 50).map((e) => ({
              ...e,
              tenantId: ctx.tenant.id,
              groupId: access.group.id,
              addedById: ctx.user.id,
            })),
          )
          .onConflictDoNothing();
      }
    });
  }
  refresh(ctx.basePath, access.group.id);
  const skipped = result.plan.length - fresh.length;
  return {
    success: `Imported ${fresh.length} reference${fresh.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}` : ""}.`,
  };
}

// ---------------- EDIT / DELETE ----------------
export async function updateReference(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantReferenceAccess(ctx, String(formData.get("referenceId") ?? ""));
  if (!access) return { message: "That reference doesn't exist." };
  if (!access.canEdit) return denyAccess(ctx.user, "edit reference", ctx.tenant.id);
  const values = readFields(formData);
  const parsed = RefFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const key = d.citationKey || access.ref.citationKey;
  const dup = await findDuplicate(ctx.tenant.id, access.group.id, key, d.doi, access.ref.id);
  if (dup) return { message: dup, values };
  await db
    .update(libraryReferences)
    .set({ ...d, citationKey: key })
    .where(and(eq(libraryReferences.id, access.ref.id), eq(libraryReferences.tenantId, ctx.tenant.id)));
  refresh(ctx.basePath, access.group.id);
  return { success: "Reference saved" };
}

export async function deleteReference(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantReferenceAccess(ctx, String(formData.get("referenceId") ?? ""));
  if (!access) return { message: "That reference doesn't exist." };
  if (!access.canEdit) return denyAccess(ctx.user, "delete reference", ctx.tenant.id);
  await db
    .delete(libraryReferences)
    .where(and(eq(libraryReferences.id, access.ref.id), eq(libraryReferences.tenantId, ctx.tenant.id)));
  refresh(ctx.basePath, access.group.id);
  return { success: `Deleted "${access.ref.citationKey}"` };
}

export async function bulkDeleteReferences(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantLibraryAccess(ctx, String(formData.get("groupId") ?? ""));
  if (!access) return { message: "That library doesn't exist." };
  if (!access.canManage) return denyAccess(ctx.user, "bulk delete references", ctx.tenant.id);
  const ids = [...new Set(formData.getAll("id").map(String).filter(Boolean))].slice(0, 500);
  if (ids.length === 0) return { message: "Select at least one reference first." };
  const deleted = await db
    .delete(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, ctx.tenant.id),
        eq(libraryReferences.groupId, access.group.id),
        inArray(libraryReferences.id, ids),
      ),
    )
    .returning({ id: libraryReferences.id });
  refresh(ctx.basePath, access.group.id);
  return { success: `Deleted ${deleted.length} reference${deleted.length === 1 ? "" : "s"}` };
}

// ---------------- ATTACH TO A PROJECT OR PAPER ----------------
async function attachTarget(ctx: TenantContext, formData: FormData) {
  const projectId = String(formData.get("projectId") ?? "").slice(0, 100);
  const submissionId = String(formData.get("submissionId") ?? "").slice(0, 100);
  if (projectId) {
    const access = await getTenantProjectAccess(ctx, projectId);
    if (!access?.canView) return null;
    return {
      kind: "project" as const,
      id: projectId,
      groupId: access.project.groupId,
      canEdit: access.canManage || access.isMember,
      path: `${ctx.basePath}/projects/${projectId}`,
    };
  }
  if (submissionId) {
    const access = await getTenantSubmissionAccess(ctx, submissionId);
    if (!access?.canView) return null;
    return {
      kind: "submission" as const,
      id: submissionId,
      groupId: access.submission.groupId,
      canEdit: access.canEdit,
      path: `${ctx.basePath}/submissions/${submissionId}`,
    };
  }
  return null;
}

export async function attachReference(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const target = await attachTarget(ctx, formData);
  if (!target) return { message: "That page doesn't exist." };
  if (!target.canEdit) return denyAccess(ctx.user, "attach reference", ctx.tenant.id);
  const refId = String(formData.get("referenceId") ?? "").slice(0, 100);
  const [ref] = await db
    .select({ id: libraryReferences.id, key: libraryReferences.citationKey })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.id, refId),
        eq(libraryReferences.tenantId, ctx.tenant.id),
        eq(libraryReferences.groupId, target.groupId),
      ),
    );
  if (!ref) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "attach reference from another library",
    });
    return { message: "Choose a reference from this group's library." };
  }
  if (target.kind === "project") {
    await db.insert(projectReferences).values({ projectId: target.id, referenceId: ref.id }).onConflictDoNothing();
  } else {
    await db.insert(submissionReferences).values({ submissionId: target.id, referenceId: ref.id }).onConflictDoNothing();
  }
  revalidatePath(target.path);
  return { success: `Attached "${ref.key}"` };
}

export async function detachReference(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const target = await attachTarget(ctx, formData);
  if (!target) return { message: "That page doesn't exist." };
  if (!target.canEdit) return denyAccess(ctx.user, "detach reference", ctx.tenant.id);
  const refId = String(formData.get("referenceId") ?? "").slice(0, 100);
  if (target.kind === "project") {
    await db
      .delete(projectReferences)
      .where(and(eq(projectReferences.projectId, target.id), eq(projectReferences.referenceId, refId)));
  } else {
    await db
      .delete(submissionReferences)
      .where(and(eq(submissionReferences.submissionId, target.id), eq(submissionReferences.referenceId, refId)));
  }
  revalidatePath(target.path);
  return { success: "Reference removed" };
}
