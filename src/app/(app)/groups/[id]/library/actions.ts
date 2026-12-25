// =============================================================
// REFERENCE LIBRARY ACTIONS. Every action checks, on the server:
//   add / import / DOI  → can view the group
//   edit / delete       → added it, or manages the group
//   attach to a project → manager or project member; to a paper → its
//                         authors or managers; the reference must be in
//                         the SAME group's library
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { REFERENCE_TYPES, libraryReferences, projectReferences, submissionReferences } from "@/db/schema";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { cleanCitationKey, makeCitationKey, normalizeDoi, parseBibtex, MAX_BIB_BYTES } from "@/lib/bibtex";
import { lookupDoi } from "@/lib/crossref";
import type { FormState } from "@/lib/form-state";
import { getLibraryAccess, getReferenceAccess } from "@/lib/library";
import { getProjectAccess } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";
import { getSubmissionAccess } from "@/lib/submissions";

const optional = (max: number, message: string) => z.string().trim().max(max, message).transform((v) => v || null);
const RefFields = z.object({
  citationKey: z.string().trim().max(100, "Keep the key under 100 characters").regex(/^[A-Za-z0-9_:.\-]*$/, "Use letters, numbers and _ : . - only"),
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
const FIELD_NAMES = ["citationKey", "entryType", "title", "authors", "year", "venue", "volume", "pages", "doi", "url"] as const;
const readFields = (formData: FormData) => Object.fromEntries(FIELD_NAMES.map((n) => [n, String(formData.get(n) ?? "")])) as Record<(typeof FIELD_NAMES)[number], string>;

function refresh(groupId: string) {
  revalidatePath(`/groups/${groupId}/library`);
  revalidatePath("/library");
}

// A key nobody in this group uses yet: smith2024deep, smith2024deepa, …b
async function freeKey(groupId: string, wanted: string) {
  const base = cleanCitationKey(wanted) || "ref";
  const rows = await db
    .select({ key: libraryReferences.citationKey })
    .from(libraryReferences)
    .where(and(eq(libraryReferences.groupId, groupId), sql`${libraryReferences.citationKey} like ${base.replace(/[%_\\]/g, "\\$&") + "%"} escape '\\'`));
  const taken = new Set(rows.map((r) => r.key.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (const suffix of "abcdefghijklmnopqrstuvwxyz") if (!taken.has(`${base}${suffix}`.toLowerCase())) return `${base}${suffix}`;
  return `${base}-${Date.now().toString(36)}`;
}

async function findDuplicate(groupId: string, key: string | null, doi: string | null, exceptId?: string) {
  const conditions = [key ? sql`lower(${libraryReferences.citationKey}) = ${key.toLowerCase()}` : undefined, doi ? sql`lower(${libraryReferences.doi}) = ${doi.toLowerCase()}` : undefined].filter(Boolean);
  if (!conditions.length) return null;
  const [dup] = await db
    .select({ id: libraryReferences.id, key: libraryReferences.citationKey, doi: libraryReferences.doi })
    .from(libraryReferences)
    .where(and(eq(libraryReferences.groupId, groupId), or(...conditions)));
  if (!dup || dup.id === exceptId) return null;
  return dup.doi && doi && dup.doi.toLowerCase() === doi.toLowerCase() ? `A reference with this DOI is already in the library (${dup.key}).` : `The key "${dup.key}" is already used in this library.`;
}

async function libraryFor(user: CurrentUser, groupId: string) {
  const access = await getLibraryAccess(user, groupId);
  if (!access?.canView) return null;
  return access;
}

// ---------------- ADD BY HAND ----------------
export async function addReference(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await libraryFor(user, String(formData.get("groupId") ?? ""));
  if (!access) return denyAccess(user, "add reference");
  const values = readFields(formData);
  const parsed = RefFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const key = d.citationKey || (await freeKey(access.group.id, makeCitationKey(d.authors, d.year, d.title)));
  const dup = await findDuplicate(access.group.id, key, d.doi);
  if (dup) return { message: dup, values };
  await db.insert(libraryReferences).values({ ...d, citationKey: key, groupId: access.group.id, addedById: user.id });
  refresh(access.group.id);
  return { success: `Added "${key}"` };
}

// ---------------- ADD BY DOI (Crossref) ----------------
export async function addByDoi(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await libraryFor(user, String(formData.get("groupId") ?? ""));
  if (!access) return denyAccess(user, "add reference by DOI");
  const values = { doi: String(formData.get("doi") ?? "").slice(0, 300) };
  const doi = normalizeDoi(values.doi);
  if (!doi) return { errors: { doi: ["Enter a DOI like 10.1109/ACCESS.2020.2977007"] }, values };
  const dup = await findDuplicate(access.group.id, null, doi);
  if (dup) return { message: dup, values };
  const limit = await rateLimit("doiLookup", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };
  const found = await lookupDoi(doi);
  if (!found.ok) return { errors: { doi: [found.error] }, values };
  const r = found.result;
  const key = await freeKey(access.group.id, r.citationKey);
  await db.insert(libraryReferences).values({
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
    addedById: user.id,
  });
  refresh(access.group.id);
  return { success: `Added "${r.title}" (${key})` };
}

// ---------------- IMPORT .bib: preview, then import ----------------
export type ImportPreview = {
  error?: string;
  success?: string;
  entries?: { citationKey: string; title: string; year: number | null; authors: string | null; duplicate: string | null }[];
};

async function planImport(groupId: string, text: string) {
  const parsed = parseBibtex(text);
  if (!parsed.ok) return { error: parsed.error } as const;
  const existing = await db
    .select({ key: libraryReferences.citationKey, doi: libraryReferences.doi })
    .from(libraryReferences)
    .where(eq(libraryReferences.groupId, groupId));
  const keys = new Set(existing.map((e) => e.key.toLowerCase()));
  const dois = new Set(existing.filter((e) => e.doi).map((e) => e.doi!.toLowerCase()));
  const plan = parsed.entries.map((e) => {
    let duplicate: string | null = null;
    if (!e.citationKey) duplicate = "No citation key";
    else if (e.doi && dois.has(e.doi.toLowerCase())) duplicate = "Same DOI already in the library";
    else if (keys.has(e.citationKey.toLowerCase())) duplicate = "Key already in the library";
    if (!duplicate) {
      // Later copies inside the same file count as duplicates too
      keys.add(e.citationKey.toLowerCase());
      if (e.doi) dois.add(e.doi.toLowerCase());
    }
    return { entry: e, duplicate };
  });
  return { plan } as const;
}

export async function previewBibtex(groupId: string, text: string): Promise<ImportPreview> {
  const user = await requireUser();
  const access = await libraryFor(user, String(groupId));
  if (!access) return denyAccess(user, "import BibTeX");
  if (typeof text !== "string" || text.length > MAX_BIB_BYTES) return { error: "The file is bigger than 2 MB." };
  const limit = await rateLimit("bibImport", user.id, user.id);
  if (!limit.ok) return { error: limit.message };
  const result = await planImport(access.group.id, text);
  if ("error" in result) return { error: result.error };
  return {
    entries: result.plan.map(({ entry, duplicate }) => ({ citationKey: entry.citationKey, title: entry.title, year: entry.year, authors: entry.authors, duplicate })),
  };
}

export async function importBibtex(groupId: string, text: string): Promise<ImportPreview> {
  const user = await requireUser();
  const access = await libraryFor(user, String(groupId));
  if (!access) return denyAccess(user, "import BibTeX");
  if (typeof text !== "string" || text.length > MAX_BIB_BYTES) return { error: "The file is bigger than 2 MB." };
  // Limited too (Security review 3): this action can be called without the
  // preview, and each call may add up to 1,000 rows
  const limit = await rateLimit("bibImport", user.id, user.id);
  if (!limit.ok) return { error: limit.message };
  const result = await planImport(access.group.id, text);
  if ("error" in result) return { error: result.error };
  const fresh = result.plan.filter((p) => !p.duplicate).map((p) => p.entry);
  if (fresh.length) {
    // In chunks (SQLite limits how many values one statement may have);
    // onConflictDoNothing covers a key added by someone else meanwhile
    await db.transaction(async (tx) => {
      for (let i = 0; i < fresh.length; i += 50) {
        await tx
          .insert(libraryReferences)
          .values(fresh.slice(i, i + 50).map((e) => ({ ...e, groupId: access.group.id, addedById: user.id })))
          .onConflictDoNothing();
      }
    });
  }
  refresh(access.group.id);
  const skipped = result.plan.length - fresh.length;
  return { success: `Imported ${fresh.length} reference${fresh.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}` : ""}.` };
}

// ---------------- EDIT / DELETE ----------------
export async function updateReference(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await getReferenceAccess(user, String(formData.get("referenceId") ?? ""));
  if (!access) return { message: "That reference doesn't exist." };
  if (!access.canEdit) return denyAccess(user, "edit reference");
  const values = readFields(formData);
  const parsed = RefFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const key = d.citationKey || access.ref.citationKey;
  const dup = await findDuplicate(access.group.id, key, d.doi, access.ref.id);
  if (dup) return { message: dup, values };
  await db.update(libraryReferences).set({ ...d, citationKey: key }).where(eq(libraryReferences.id, access.ref.id));
  refresh(access.group.id);
  return { success: "Reference saved" };
}

export async function deleteReference(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await getReferenceAccess(user, String(formData.get("referenceId") ?? ""));
  if (!access) return { message: "That reference doesn't exist." };
  if (!access.canEdit) return denyAccess(user, "delete reference");
  await db.delete(libraryReferences).where(eq(libraryReferences.id, access.ref.id));
  refresh(access.group.id);
  return { success: `Deleted "${access.ref.citationKey}"` };
}

// ---------------- ATTACH TO A PROJECT OR PAPER ----------------
async function attachTarget(user: CurrentUser, formData: FormData) {
  const projectId = String(formData.get("projectId") ?? "").slice(0, 100);
  const submissionId = String(formData.get("submissionId") ?? "").slice(0, 100);
  if (projectId) {
    const access = await getProjectAccess(user, projectId);
    if (!access?.canView) return null;
    return { kind: "project" as const, id: projectId, groupId: access.project.groupId, canEdit: access.canManage || access.isMember, path: `/projects/${projectId}` };
  }
  if (submissionId) {
    const access = await getSubmissionAccess(user, submissionId);
    if (!access?.canView) return null;
    return { kind: "submission" as const, id: submissionId, groupId: access.submission.groupId, canEdit: access.canEdit, path: `/submissions/${submissionId}` };
  }
  return null;
}

export async function attachReference(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const target = await attachTarget(user, formData);
  if (!target) return { message: "That page doesn't exist." };
  if (!target.canEdit) return denyAccess(user, "attach reference");
  const refId = String(formData.get("referenceId") ?? "").slice(0, 100);
  const [ref] = await db
    .select({ id: libraryReferences.id, key: libraryReferences.citationKey })
    .from(libraryReferences)
    .where(and(eq(libraryReferences.id, refId), eq(libraryReferences.groupId, target.groupId)));
  if (!ref) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "attach reference from another library" });
    return { message: "Choose a reference from this group's library." };
  }
  if (target.kind === "project") await db.insert(projectReferences).values({ projectId: target.id, referenceId: ref.id }).onConflictDoNothing();
  else await db.insert(submissionReferences).values({ submissionId: target.id, referenceId: ref.id }).onConflictDoNothing();
  revalidatePath(target.path);
  return { success: `Attached "${ref.key}"` };
}

export async function detachReference(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const target = await attachTarget(user, formData);
  if (!target) return { message: "That page doesn't exist." };
  if (!target.canEdit) return denyAccess(user, "detach reference");
  const refId = String(formData.get("referenceId") ?? "").slice(0, 100);
  if (target.kind === "project") await db.delete(projectReferences).where(and(eq(projectReferences.projectId, target.id), eq(projectReferences.referenceId, refId)));
  else await db.delete(submissionReferences).where(and(eq(submissionReferences.submissionId, target.id), eq(submissionReferences.referenceId, refId)));
  revalidatePath(target.path);
  return { success: "Reference removed" };
}
