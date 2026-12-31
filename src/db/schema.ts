// =============================================================
// DATABASE SCHEMA
// Every table in the app is defined here. Drizzle reads this file
// to create the SQL tables (via migrations in the /drizzle folder).
// =============================================================

import { relations, sql } from "drizzle-orm";
import { sqliteTable, text, integer, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { PermissionKey } from "@/lib/permissions";

// ---------- Small helpers reused by every table ----------

// Primary key: a random unique text id, e.g. "3f2c9a1e-..."
const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

// "created_at" column, filled in automatically when a row is inserted
const createdAt = () =>
  integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date());

// ---------- Allowed values ("enums") ----------
// SQLite has no real enum type, so we list the allowed values here
// and Drizzle + TypeScript make sure we only ever use these.

export const USER_ROLES = ["admin", "supervisor", "researcher"] as const;
export const GROUP_OVERRIDE_TARGET_TYPES = ["role", "member"] as const;
export const GROUP_MEMBER_ROLES = ["lead", "member"] as const;
export const INVITE_STATUSES = ["pending", "accepted", "declined"] as const;
export const PROJECT_STATUSES = ["planning", "active", "on_hold", "completed"] as const;
export const TASK_STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
// The starting list of venue types. Admins can edit the list on /admin/settings,
// so venues.type is plain text checked against the settings, not a fixed enum.
export const VENUE_TYPES = ["journal", "conference"] as const;
export const ACCENT_COLORS = ["indigo", "blue", "emerald", "violet", "rose", "amber"] as const;
export const REGISTRATION_MODES = ["open", "domains", "invite"] as const;
export const TENANT_STATUSES = ["active", "suspended"] as const;
export const QUARTILES = ["Q1", "Q2", "Q3", "Q4"] as const;
export const SUBMISSION_STATUSES = [
  "drafting",
  "internal_review",
  "submitted",
  "under_review",
  "revision",
  "accepted",
  "rejected",
  "published",
] as const;
export const DECISIONS = ["minor_revision", "major_revision", "accept", "reject"] as const;
// Notification kinds that can reach people outside the app, and digest choices
export const NOTIFY_KINDS = ["mention", "assigned", "review", "status"] as const;
export type NotifyPrefs = Partial<Record<(typeof NOTIFY_KINDS)[number], { email?: boolean; push?: boolean }>> & { other?: { push?: boolean } };
export const DIGEST_FREQUENCIES = ["off", "daily", "weekly"] as const;
// Systematic literature reviews (SLR)
export const REVIEW_PHASES = [
  "exploratory",
  "protocol_draft",
  "protocol_locked",
  "searching",
  "screening",
  "extraction",
  "synthesis",
  "manuscript",
  "completed",
] as const;
export const REVIEW_TITLE_STYLES = ["descriptive", "question", "comparative"] as const;
export const REVIEW_FRAMEWORKS = ["picoc", "pcc", "pico", "peco", "spider", "custom"] as const;
export const REVIEW_STARTING_POINTS = ["idea", "questions", "existing_protocol"] as const;
export const DIRECTION_STATUSES = ["exploring", "primary", "archived"] as const;
export const EXTRACTION_VERIFICATION_MODES = ["single", "second_reviewer", "dual_independent"] as const;
export const PROTOCOL_IMPORT_METHODS = ["upload", "structured", "manual"] as const;
export const PROTOCOL_IMPORT_STATUSES = ["draft", "verified", "applied"] as const;
export const GAP_VALIDATION_STAGES = ["exploratory", "formal"] as const;
export const GAP_FORMAL_OUTCOMES = ["supported", "partially_supported", "inconclusive", "refuted"] as const;
export const REVIEW_SCREENING_MODES = ["single", "dual_blind"] as const;
export const REVIEW_CRITERION_KINDS = ["inclusion", "exclusion"] as const;
export const REVIEW_CHECKLIST_KINDS = [
  "preliminary",
  "topic_selection",
  "prisma_2020",
  "submission_package",
] as const;
export const REVIEW_SEARCH_PHASES = ["exploratory", "formal"] as const;
export const REVIEW_STUDY_POOLS = ["exploratory", "formal"] as const;
export const REVIEW_DISCOVERY_METHODS = [
  "database",
  "backward_citation",
  "forward_citation",
  "related",
  "manual",
] as const;
export const REVIEW_READING_STATUSES = [
  "not_screened",
  "title_screened",
  "abstract_screened",
  "full_text_needed",
  "full_text_read",
  "included",
  "excluded",
  "background_only",
] as const;
export const REVIEW_SCREENING_STAGES = ["title_abstract", "full_text"] as const;
export const REVIEW_STUDY_DECISIONS = [
  "pending",
  "included",
  "excluded_ta",
  "excluded_ft",
  "background_only",
] as const;
export const REVIEW_FULL_TEXT_STATUSES = [
  "unknown",
  "sought",
  "retrieved",
  "not_retrieved",
] as const;
export const REVIEW_VOTE_CHOICES = ["include", "exclude", "maybe"] as const;

// Release 5 enums: formal retrieval, draft import queues, dedup provenance, criterion checks & adjudication
export const STUDY_SOURCE_MATCH_KINDS = [
  "initial",
  "exact_doi_linked",
  "confirmed_duplicate",
  "exploratory_promoted",
  "related_version",
] as const;
export const IMPORT_BATCH_STATUSES = ["draft", "released", "discarded"] as const;
export const CRITERION_CHECK_STATUSES = ["met", "not_met", "unclear", "not_applicable"] as const;
export const SCREENING_ESCALATION_KINDS = [
  "protocol_escalation",
  "insufficient_information",
  "retrieval_issue",
] as const;
export const SCREENING_ESCALATION_STATUSES = ["open", "resolved"] as const;
export const CONFLICT_MESSAGE_KINDS = [
  "comment",
  "consensus_proposal",
  "consensus_confirm",
  "adjudication_request",
] as const;
export const CONFLICT_RESOLUTION_METHODS = ["consensus", "adjudication"] as const;

export type ImportRecordClassification =
  | "new"
  | "exact_formal_doi"
  | "exploratory_match"
  | "uncertain_duplicate"
  | "related_version_candidate"
  | "invalid_metadata";

export type ImportRecordResolution =
  | "auto_new"
  | "auto_link_formal"
  | "auto_promote_exploratory"
  | "same_paper"
  | "related_versions"
  | "keep_separate"
  | "decide_later";

export type ImportBatchRecord = {
  index: number;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  volume: string | null;
  pages: string | null;
  doi: string | null;
  url: string | null;
  abstract: string | null;
  citationKey: string;
  entryType: (typeof REFERENCE_TYPES)[number];
  bibtexRaw: string;
  classification: ImportRecordClassification;
  matchedStudyId: string | null;
  matchedPaperCode: string | null;
  matchedPool: "exploratory" | "formal" | null;
  matchedTitle: string | null;
  matchedYear: number | null;
  matchedAuthors: string | null;
  matchedDoi: string | null;
  matchedVenue: string | null;
  matchedHasPdf: boolean;
  matchedSourceCount: number;
  resolution: ImportRecordResolution;
  mergeMissing: boolean;
  validationErrors: string[];
};

// Phase 3 enums: extraction form, gap analysis & existing-review matrix
export const EXTRACTION_FIELD_TYPES = [
  "text",
  "number_unit",
  "select",
  "multi_select",
  "boolean",
] as const;
export const EXTRACTION_VALUE_STATUSES = ["empty", "extracted", "nr", "na"] as const;
export const STUDY_RELEVANCE_LEVELS = ["high", "medium", "low"] as const;
export const EXISTING_REVIEW_TYPES = [
  "unverified",
  "systematic_review",
  "scoping_review",
  "mapping_study",
  "narrative_survey",
  "bibliometric",
  "other",
] as const;
export const OVERLAP_DECISIONS = [
  "not_assessed",
  "substantial_overlap",
  "exact_duplicate",
  "outdated_coverage",
  "different_question",
  "different_methodology",
  "complementary_scope",
  "excludes_population",
  "omits_dimension",
  "ongoing_registered",
  "narrative_only",
  "insufficient_information",
] as const;
export const GAP_STATUSES = [
  "candidate",
  "under_investigation",
  "justified",
  "formally_assessed",
  "verified",
  "addressed",
  "out_of_scope",
] as const;
export const GAP_LINK_STANCES = ["supports", "challenges", "previous_review"] as const;

// Phase 4 enums: quality appraisal, synthesis, hybrid venues & manuscript draft
export const VENUE_REVIEW_POLICIES = ["yes", "conditional", "no", "unknown"] as const;
export const QUALITY_JUDGMENTS = ["yes", "partial", "no", "unclear", "na"] as const;
export const SYNTHESIS_APPROACHES = [
  "narrative",
  "thematic",
  "quantitative_summary",
  "meta_analysis",
] as const;
export const TARGET_VENUE_STATUSES = [
  "candidate",
  "shortlisted",
  "primary",
  "ruled_out",
] as const;

// Release 6 enums: study designs, extraction verification, reconciliation, structured findings & impact review
export const STUDY_DESIGN_TYPES = [
  "experimental_flight",
  "simulation",
  "hardware_benchmark",
  "comparative_empirical",
  "case_study",
  "theoretical_method",
  "mixed_methods",
  "other",
] as const;
export const EXTRACTION_VERIFICATION_STATUSES = ["unverified", "verified", "needs_revision"] as const;
export const EXTRACTION_RECONCILIATION_DISPOSITIONS = [
  "agreed",
  "reconciled",
  "kept_both_conditions",
] as const;
export const IMPACT_REVIEW_STATUSES = ["current", "needs_review"] as const;
export const ANSWER_CONCLUSION_STATUSES = [
  "answered_with_evidence",
  "insufficient_evidence",
  "no_eligible_studies",
] as const;
export type AnswerConclusionStatus = (typeof ANSWER_CONCLUSION_STATUSES)[number];
export const FINDING_SOURCE_STANCES = ["supporting", "contradictory", "contextual"] as const;

// Release 7 enums & types: external manuscript versions, reporting locations & immutable evidence packages
export const EVIDENCE_PACKAGE_KINDS = ["draft", "final"] as const;

export type EvidencePackageManifest = {
  schemaVersion: number;
  kind: "draft" | "final";
  label: string;
  generatedAt: string;
  reviewId: string;
  reviewTitle: string;
  protocolLockedAt: string | null;
  protocolAmendmentsCount: number;
  protocolCoreComplete: boolean;
  externalManuscript: {
    id: string;
    versionNumber: number;
    label: string;
    externalUrl: string | null;
    fileName: string | null;
  } | null;
  submissionId: string | null;
  prismaReconciled: boolean;
  prismaExceptionNote?: string | null;
  prismaExceptionSignature?: string | null;
  prismaCounts: Record<string, unknown>;
  counts: {
    totalStudies: number;
    formalStudies: number;
    includedStudies: number;
    excludedTA: number;
    excludedFT: number;
    findings: number;
    answers: number;
    confirmedPrismaItems: number;
  };
  findingsSummary: {
    id: string;
    questionCode: string;
    title: string;
    revision: number;
    impactStatus: string;
  }[];
  reportingLocations: {
    itemKey: string;
    location: string | null;
    confirmed: boolean;
  }[];
};

export type ReviewManuscriptDraft = {
  relatedWork?: string;
  threatsInternal?: string;
  threatsExternal?: string;
  threatsConstruct?: string;
  threatsConclusion?: string;
  registration?: string;
  amendments?: string;
  funding?: string;
  conflicts?: string;
  availability?: string;
  abstract?: string;
  introduction?: string;
  methodology?: string;
  results?: string;
  taxonomy?: string;
  discussion?: string;
  futureDirections?: string;
  conclusion?: string;
};

export type ReviewSearchConcept = {
  concept: string;
  synonyms: string[];
};

export type ReviewFrameworkData = {
  population?: string;
  intervention?: string;
  comparison?: string;
  outcome?: string;
  context?: string;
  concept?: string;
  customNotes?: string;
  studyDesign?: string;
  timePeriod?: string;
};

export type ReviewTopicEvaluation = {
  importance?: string;
  researchability?: string;
  feasibility?: string;
  scope?: string;
  contributionFit?: string;
  interest?: string;
  workloadNote?: string;
  grandmaTechnical?: string;
  grandmaPlain?: string;
  newspaperNeed?: string;
  newspaperStakeholders?: string;
  citationSummary?: string;
  debateSignals?: string[];
};

export type ReviewDirectionAssessment = {
  importance?: string;
  researchability?: string;
  feasibility?: string;
  scope?: string;
  contribution?: string;
  interest?: string;
  problemUnderstanding?: string;
  existingResearchNotes?: string;
  debateNotes?: string;
  contributionSummary?: string;
};

export type ProtocolImportItemStatus =
  | "suggested"
  | "confirmed"
  | "ambiguous"
  | "missing"
  | "manual"
  | "rejected";

export type ProtocolImportItem = {
  id: string;
  fieldKey: string;
  label: string;
  critical: boolean;
  value: string;
  status: ProtocolImportItemStatus;
  sourcePage?: number | null;
  sourceExcerpt?: string | null;
};

export const REVIEW_FEATURE_KEYS = [
  "topicCoaching",
  "landscapeGaps",
  "prismaChecklist",
  "advancedExtraction",
  "qualityAppraisal",
  "manuscriptWorkspace",
  "recordManager",
] as const;
export type ReviewFeatureKey = (typeof REVIEW_FEATURE_KEYS)[number];
export type ReviewEnabledFeatures = Partial<Record<ReviewFeatureKey, boolean>>;

// =============================================================
// 0. TENANTS & MEMBERSHIPS (multi-tenant workspaces)
// Each tenant is an independent lab or department at /t/<slug>.
// Settings live directly on the tenant row (replacing singleton app_settings).
// =============================================================
export const tenants = sqliteTable(
  "tenants",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status", { enum: TENANT_STATUSES }).notNull().default("active"),
    logoKey: text("logo_key"), // file key in storage.ts, e.g. tenants/<tenantId>/settings/logo-<random>.png
    logoType: text("logo_type"), // image/png, image/jpeg or image/webp
    accentColor: text("accent_color", { enum: ACCENT_COLORS }).notNull().default("indigo"),
    registrationMode: text("registration_mode", { enum: REGISTRATION_MODES }).notNull().default("open"),
    allowedDomains: text("allowed_domains", { mode: "json" }).$type<string[]>().notNull().default([]),
    venueTypes: text("venue_types", { mode: "json" }).$type<string[]>().notNull().default(["journal", "conference"]),
    researchAreas: text("research_areas", { mode: "json" }).$type<string[]>().notNull().default([]),
    deadlineWarningDays: integer("deadline_warning_days").notNull().default(30),
    weekStartsOn: integer("week_starts_on").notNull().default(6),
    timezone: text("timezone").notNull().default("Asia/Dhaka"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("tenants_status_idx").on(t.status)],
);

// Singleton platform-wide tenancy configuration (managed on /platform).
export const platformSettings = sqliteTable("platform_settings", {
  id: integer("id").primaryKey().default(1),
  multiTenantEnabled: integer("multi_tenant_enabled", { mode: "boolean" }).notNull().default(true),
  allowSelfServeWorkspaces: integer("allow_self_serve_workspaces", { mode: "boolean" }).notNull().default(true),
  primaryTenantId: text("primary_tenant_id").references(() => tenants.id, { onDelete: "set null" }),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date()),
});
export type PlatformSettingsRow = typeof platformSettings.$inferSelect;

// Per-tenant membership: one global user can belong to many tenants with different roles
export const tenantAliases = sqliteTable("tenant_aliases", {
  slug: text("slug").primaryKey(),
  tenantId: text("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
});

export const tenantMemberships = sqliteTable(
  "tenant_memberships",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: USER_ROLES }).notNull().default("researcher"),
    designation: text("designation"),
    department: text("department"),
    // Only an offer outstanding at group join can still be accepted afterwards.
    pendingRoleInviteId: text("pending_role_invite_id"),
    // Suspends access to THIS tenant only (does not affect other tenants or global login)
    disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
    // Secret calendar feed link hash for THIS tenant only (revoked if member is disabled/removed)
    calendarTokenHash: text("calendar_token_hash").unique(),
    joinedAt: integer("joined_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId] }),
    index("tenant_memberships_user_idx").on(t.userId),
    index("tenant_memberships_tenant_role_idx").on(t.tenantId, t.role),
  ],
);

// Custom Discord-style workspace roles (many-to-many with members, ordered by position)
export const tenantRoles = sqliteTable(
  "tenant_roles",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color").notNull().default("#6366f1"),
    position: integer("position").notNull().default(10),
    permissions: text("permissions", { mode: "json" }).$type<PermissionKey[]>().notNull().default([]),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    systemKey: text("system_key"), // "admin" | "supervisor" | "researcher" for starter presets (still editable!)
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("tenant_roles_tenant_name_idx").on(t.tenantId, t.name),
    index("tenant_roles_tenant_pos_idx").on(t.tenantId, t.position),
  ],
);

// Many-to-many: which custom roles each workspace member holds (@everyone is implicit)
export const tenantMemberRoles = sqliteTable(
  "tenant_member_roles",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => tenantRoles.id, { onDelete: "cascade" }),
    assignedById: text("assigned_by_id").references(() => users.id, { onDelete: "set null" }),
    assignedAt: integer("assigned_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.roleId] }),
    index("tenant_member_roles_tenant_user_idx").on(t.tenantId, t.userId),
    index("tenant_member_roles_role_idx").on(t.roleId),
  ],
);

// Invitations sent by email to join a tenant directly
export const tenantInvites = sqliteTable(
  "tenant_invites",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: USER_ROLES }).notNull().default("researcher"),
    roleId: text("role_id").references(() => tenantRoles.id, { onDelete: "set null" }),
    invitedById: text("invited_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: INVITE_STATUSES }).notNull().default("pending"),
    expiresAt: integer("expires_at", { mode: "timestamp" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("tenant_invites_tenant_email_status_idx").on(t.tenantId, t.email, t.status),
    index("tenant_invites_email_status_idx").on(t.email, t.status),
  ],
);

// =============================================================
// 1. USERS
// Everyone who can log in globally. Roles within each workspace
// live in tenant_memberships; isSuperAdmin grants /platform access.
// =============================================================
export const users = sqliteTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  // Platform super-admin: manages /platform/* (does NOT bypass tenant membership)
  isSuperAdmin: integer("is_super_admin", { mode: "boolean" }).notNull().default(false),
  designation: text("designation"), // e.g. "Assistant Professor", "MSc student"
  department: text("department"),
  // A disabled user can't log in, and their open sessions stop working at once
  disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
  // Set by an admin password reset: the user must pick a new password first
  mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
  // Stored inside the login cookie. Increasing it logs out every device at once
  // (password change, admin reset, disable, "Log out of all devices").
  sessionVersion: integer("session_version").notNull().default(0),
  // Set when the user clicks the link in the verification email.
  // The migration marked every account that existed before email verification as verified.
  emailVerifiedAt: integer("email_verified_at", { mode: "timestamp" }),
  // Two-step login. The secret is ENCRYPTED (AES-256-GCM, see src/lib/totp.ts).
  totpSecret: text("totp_secret"),
  totpEnabledAt: integer("totp_enabled_at", { mode: "timestamp" }),
  // The last 30-second "step" a code was accepted for: an older or equal step
  // is refused, so a code can't be used twice (replay protection).
  totpLastStep: integer("totp_last_step"),
  // Which notifications reach this user by email and push (see src/lib/notify.ts)
  notifyPrefs: text("notify_prefs", { mode: "json" }).$type<NotifyPrefs>(),
  digestFrequency: text("digest_frequency", { enum: DIGEST_FREQUENCIES }).notNull().default("weekly"),
  lastDigestSentAt: integer("last_digest_sent_at", { mode: "timestamp" }),
  createdAt: createdAt(),
});

// =============================================================
// 2. RESEARCH GROUPS
// A lab/group led by one supervisor, with many members.
// =============================================================
export const researchGroups = sqliteTable(
  "research_groups",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    supervisorId: text("supervisor_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("research_groups_tenant_idx").on(t.tenantId),
    index("research_groups_tenant_supervisor_idx").on(t.tenantId, t.supervisorId),
  ],
);

// Which users belong to which group (many-to-many)
export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: GROUP_MEMBER_ROLES }).notNull().default("member"),
    joinedAt: integer("joined_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  // The user_id index makes "which groups am I in?" fast (it runs on most pages)
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("group_members_user_idx").on(t.userId)],
);

// Per-group Discord-style permission overrides (Allow / Inherit / Deny) for roles or members
export const groupPermissionOverrides = sqliteTable(
  "group_permission_overrides",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: GROUP_OVERRIDE_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(), // tenant_roles.id when targetType='role', users.id when targetType='member'
    allow: text("allow", { mode: "json" }).$type<PermissionKey[]>().notNull().default([]),
    deny: text("deny", { mode: "json" }).$type<PermissionKey[]>().notNull().default([]),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("group_overrides_group_target_idx").on(t.groupId, t.targetType, t.targetId),
    index("group_overrides_tenant_group_idx").on(t.tenantId, t.groupId),
  ],
);

// Invitations sent by email to join a group
export const groupInvites = sqliteTable(
  "group_invites",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    invitedById: text("invited_by_id")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: INVITE_STATUSES }).notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [
    index("group_invites_tenant_email_status_idx").on(t.tenantId, t.email, t.status),
    index("group_invites_email_status_idx").on(t.email, t.status),
  ],
);

// =============================================================
// 3. PROJECTS, MILESTONES, TASKS
// =============================================================
export const projects = sqliteTable(
  "projects",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status", { enum: PROJECT_STATUSES }).notNull().default("planning"),
    researchArea: text("research_area"), // optional tag from the tenant's list
    startDate: integer("start_date", { mode: "timestamp" }),
    endDate: integer("end_date", { mode: "timestamp" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("projects_tenant_group_idx").on(t.tenantId, t.groupId),
    index("projects_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

// Which users work on which project (many-to-many)
export const projectMembers = sqliteTable(
  "project_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index("project_members_user_idx").on(t.userId)],
);

export const milestones = sqliteTable("milestones", {
  id: id(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  dueDate: integer("due_date", { mode: "timestamp" }),
  completed: integer("completed", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const tasks = sqliteTable(
  "tasks",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    milestoneId: text("milestone_id").references(() => milestones.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status", { enum: TASK_STATUSES }).notNull().default("todo"),
    priority: text("priority", { enum: TASK_PRIORITIES }).notNull().default("medium"),
    assigneeId: text("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => users.id),
    // Where the task's bar starts on the timeline (empty = the created date)
    startDate: integer("start_date", { mode: "timestamp" }),
    dueDate: integer("due_date", { mode: "timestamp" }),
    position: integer("position").notNull().default(0), // order inside a kanban column
    // When the task last moved to Done (cleared if it moves out again). Used by the charts.
    completedAt: integer("completed_at", { mode: "timestamp" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    // "My tasks" filters by assignee AND status, so one index covers both
    index("tasks_assignee_status_idx").on(t.assigneeId, t.status),
    index("tasks_completed_idx").on(t.completedAt),
    // The board sorts each column by position (cards can be reordered)
    index("tasks_project_status_position_idx").on(t.projectId, t.status, t.position),
  ],
);

// A task's checklist ("3/5" on the kanban card)
export const taskChecklistItems = sqliteTable(
  "task_checklist_items",
  {
    id: id(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(), // at most 200 characters (checked in the action)
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    position: integer("position").notNull().default(0),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("task_checklist_task_idx").on(t.taskId, t.position)],
);

// Files attached to a task (stored like manuscripts, under tasks/<taskId>/)
export const taskAttachments = sqliteTable(
  "task_attachments",
  {
    id: id(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(), // the original name, shown to people
    filePath: text("file_path").notNull().unique(), // the storage key
    contentType: text("content_type").notNull(), // decided by the server from the file's bytes
    size: integer("size").notNull(),
    uploadedById: text("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("task_attachments_task_idx").on(t.taskId)],
);

// =============================================================
// 4. PUBLICATIONS: VENUES, SUBMISSIONS, MANUSCRIPTS, DECISIONS
// =============================================================

// A journal or conference that papers can be sent to (scoped per tenant)
export const venues = sqliteTable(
  "venues",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").notNull(), // one of the venue types in tenants.venueTypes
    publisher: text("publisher"),
    quartile: text("quartile", { enum: QUARTILES }),
    url: text("url"),
    deadline: integer("deadline", { mode: "timestamp" }), // mainly for conferences
    // Phase 4 (Option C): optional publishing / systematic-review policy metadata
    acceptsSystematicReviews: text("accepts_systematic_reviews", { enum: VENUE_REVIEW_POLICIES }),
    indexingNote: text("indexing_note"),
    openAccessFeeNote: text("open_access_fee_note"),
    methodExpectations: text("method_expectations"),
    createdAt: createdAt(),
  },
  (t) => [
    index("venues_tenant_idx").on(t.tenantId),
    index("venues_tenant_deadline_idx").on(t.tenantId, t.deadline),
  ],
);

// One paper going through the publication pipeline
export const submissions = sqliteTable(
  "submissions",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    venueId: text("venue_id").references(() => venues.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    abstract: text("abstract"),
    status: text("status", { enum: SUBMISSION_STATUSES }).notNull().default("drafting"),
    researchArea: text("research_area"), // optional tag from the tenant's list
    correspondingAuthorId: text("corresponding_author_id")
      .notNull()
      .references(() => users.id),
    // Supervisor approval is required before status can become "submitted"
    approvedById: text("approved_by_id").references(() => users.id),
    approvedAt: integer("approved_at", { mode: "timestamp" }),
    submittedAt: integer("submitted_at", { mode: "timestamp" }),
    doi: text("doi"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("submissions_group_status_idx").on(t.groupId, t.status),
    index("submissions_tenant_group_status_idx").on(t.tenantId, t.groupId, t.status),
  ],
);

// Co-authors of a submission, in author order
export const submissionAuthors = sqliteTable(
  "submission_authors",
  {
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    authorOrder: integer("author_order").notNull(),
  },
  (t) => [primaryKey({ columns: [t.submissionId, t.userId] })],
);

// Each uploaded draft of the paper (v1, v2, v3 ...)
export const manuscriptVersions = sqliteTable(
  "manuscript_versions",
  {
    id: id(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    fileName: text("file_name").notNull(),
    filePath: text("file_path").notNull(),
    note: text("note"),
    uploadedById: text("uploaded_by_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  // Each version number is used once per paper. If two uploads race for "v3",
  // the database refuses the second one instead of storing two v3s.
  (t) => [uniqueIndex("manuscript_versions_number_idx").on(t.submissionId, t.version)],
);

// Decisions received from the journal/conference after review
export const reviewDecisions = sqliteTable("review_decisions", {
  id: id(),
  submissionId: text("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  round: integer("round").notNull(),
  decision: text("decision", { enum: DECISIONS }).notNull(),
  reviewerComments: text("reviewer_comments"),
  // The highest manuscript version that existed when this decision arrived.
  // "Resubmit" needs a version newer than this. (Comparing version numbers is
  // safer than comparing times, which are only stored to the second.)
  latestVersion: integer("latest_version"),
  receivedAt: integer("received_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// =============================================================
// 5. COLLABORATION: COMMENTS, NOTIFICATIONS, ACTIVITY LOG
// =============================================================

// Feedback thread. A comment belongs to a task, submission, review, or review study.
export const comments = sqliteTable(
  "comments",
  {
    id: id(),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    submissionId: text("submission_id").references(() => submissions.id, {
      onDelete: "cascade",
    }),
    reviewId: text("review_id").references(() => literatureReviews.id, {
      onDelete: "cascade",
    }),
    reviewStudyId: text("review_study_id").references(() => reviewStudies.id, {
      onDelete: "cascade",
    }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("comments_task_idx").on(t.taskId),
    index("comments_submission_idx").on(t.submissionId),
    index("comments_review_idx").on(t.reviewId),
    index("comments_review_study_idx").on(t.reviewStudyId),
  ],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    // Permanently nullable: null = global account security alert (shown in every workspace)
    tenantId: text("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    link: text("link"), // page to open when the notification is clicked
    read: integer("read", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  // The bell counts unread rows for one user on every page, so index both columns
  (t) => [
    index("notifications_user_read_idx").on(t.userId, t.read),
    index("notifications_user_tenant_read_idx").on(t.userId, t.tenantId, t.read),
  ],
);

// "Who did what, when" — shown as a history feed
export const activityLogs = sqliteTable(
  "activity_logs",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(), // e.g. "moved task to In review"
    entityType: text("entity_type").notNull(), // "task", "submission", "project" ...
    entityId: text("entity_id").notNull(),
    // Which group / project the entry belongs to, so the group page and the
    // project page can each show their own feed. Plain text (no foreign key)
    // on purpose: history should survive even if the group or project is deleted.
    groupId: text("group_id"),
    projectId: text("project_id"),
    createdAt: createdAt(),
  },
  // The project and group pages show their newest entries first
  (t) => [
    index("activity_project_idx").on(t.projectId, t.createdAt),
    index("activity_group_idx").on(t.groupId, t.createdAt),
    index("activity_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("activity_tenant_group_idx").on(t.tenantId, t.groupId, t.createdAt),
    index("activity_tenant_project_idx").on(t.tenantId, t.projectId, t.createdAt),
  ],
);

// =============================================================
// 6. SECURITY: LOGIN ATTEMPTS, RATE LIMITS, SECURITY LOG
// =============================================================

// One row per FAILED login. 5 failures for an email within 15 minutes
// locks that email for a while (see src/app/(auth)/actions.ts).
export const loginAttempts = sqliteTable(
  "login_attempts",
  {
    id: id(),
    email: text("email").notNull(),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("login_attempts_email_idx").on(t.email, t.createdAt)],
);

// Fixed-window counters for src/lib/rate-limit.ts. One row per
// "action + who" (e.g. "comment:user-arif"); the primary key is its index.
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(), // milliseconds since 1970
  count: integer("count").notNull(),
});

export const SECURITY_EVENT_TYPES = [
  "login_failed",
  "login_locked",
  "permission_denied",
  "rate_limited",
  "role_changed",
  "user_disabled",
  "user_enabled",
  "password_reset",
  "settings_changed",
  // Email, two-step login, devices and bot checks
  "email_failed",
  "email_verified",
  "reset_requested",
  "reset_completed",
  "email_changed",
  "totp_enabled",
  "totp_disabled",
  "totp_reset",
  "totp_failed",
  "recovery_code_used",
  "new_device_login",
  "device_logged_out",
  "bot_check_failed",
  "pwned_check_unavailable",
  // Multi-tenant events
  "tenant_created",
  "tenant_updated",
  "tenant_suspended",
  "tenant_reactivated",
  "tenant_deleted",
  "user_created",
  "user_updated",
  "user_deleted",
  "member_invited",
  "member_updated",
  "member_removed",
  "member_left",
  "member_disabled",
  "member_enabled",
  "invite_cancelled",
  "role_created",
  "role_updated",
  "role_deleted",
  "member_roles_updated",
  "group_overrides_updated",
  "super_admin_changed",
  "platform_settings_changed",
] as const;

// Security log, shown to admins on /admin/security and super-admins on /platform/security.
// Written only on failures and admin actions, so normal requests never pay for it.
// user_id is plain text (no foreign key) so the log survives a deleted account.
// tenant_id is permanently nullable: null = global auth or platform event.
export const securityEvents = sqliteTable(
  "security_events",
  {
    id: id(),
    tenantId: text("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    type: text("type", { enum: SECURITY_EVENT_TYPES }).notNull(),
    userId: text("user_id"), // who did it (null if not logged in)
    email: text("email"), // e.g. the email typed into the login form
    ip: text("ip"),
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [
    index("security_events_created_idx").on(t.createdAt),
    index("security_events_tenant_created_idx").on(t.tenantId, t.createdAt),
  ],
);

// =============================================================
// 8. ACCOUNT SECURITY: email, tokens, 2FA codes, devices
// =============================================================

// Emails written here instead of being sent (development and the tests).
// The tests read verification and reset links from this table.
export const emailOutbox = sqliteTable("email_outbox", {
  id: id(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  text: text("text").notNull(),
  html: text("html").notNull(),
  createdAt: createdAt(),
});

export const EMAIL_TOKEN_PURPOSES = ["verify", "reset", "change_email"] as const;

// One-time links sent by email. Only the SHA-256 HASH of the token is
// stored, never the token itself.
export const emailTokens = sqliteTable(
  "email_tokens",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: EMAIL_TOKEN_PURPOSES }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    newEmail: text("new_email"), // only for change_email
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp" }),
    createdAt: createdAt(),
  },
  (t) => [index("email_tokens_user_idx").on(t.userId, t.purpose)],
);

// Two-step login recovery codes: 10 per user, stored as hashes, each usable once
export const recoveryCodes = sqliteTable(
  "recovery_codes",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: integer("used_at", { mode: "timestamp" }),
    createdAt: createdAt(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

// One row per login ("device"). The login cookie carries the row's id, and
// getCurrentUser() checks it in the same query it already runs.
export const sessions = sqliteTable(
  "sessions",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
    ip: text("ip"),
    userAgent: text("user_agent"),
    deviceLabel: text("device_label"), // e.g. "Chrome on Linux"
    revokedAt: integer("revoked_at", { mode: "timestamp" }),
  },
  (t) => [index("sessions_user_idx").on(t.userId, t.lastSeenAt), index("sessions_last_seen_idx").on(t.lastSeenAt)],
);

// =============================================================
// 9. COLLABORATION EXTRAS: mentions, push notifications
// =============================================================

// Who was @mentioned in a comment (only people who can view its task/paper)
export const commentMentions = sqliteTable(
  "comment_mentions",
  {
    commentId: text("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.userId] })],
);

// One row per browser/phone that allowed notifications ("push")
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(), // the push service address (secret-ish)
    p256dh: text("p256dh").notNull(), // the browser's encryption keys
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    lastSuccessAt: integer("last_success_at", { mode: "timestamp" }),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

// Pushes "sent" in WEB_PUSH_MODE=outbox (the tests read them from here)
export const pushOutbox = sqliteTable("push_outbox", {
  id: id(),
  userId: text("user_id").notNull(),
  endpoint: text("endpoint").notNull(),
  payload: text("payload").notNull(),
  createdAt: createdAt(),
});

// =============================================================
// REFERENCE LIBRARY (one per research group)
// =============================================================

export const REFERENCE_TYPES = ["article", "inproceedings", "book", "incollection", "phdthesis", "mastersthesis", "techreport", "misc"] as const;

export const libraryReferences = sqliteTable(
  "library_references",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    citationKey: text("citation_key").notNull(), // e.g. smith2024deep, unique inside the group
    entryType: text("entry_type", { enum: REFERENCE_TYPES }).notNull().default("article"),
    title: text("title").notNull(),
    authors: text("authors"), // "Smith, John and Doe, Jane" (BibTeX style)
    year: integer("year"),
    venue: text("venue"), // journal / booktitle / publisher
    volume: text("volume"),
    pages: text("pages"),
    doi: text("doi"),
    url: text("url"),
    bibtexRaw: text("bibtex_raw"), // the entry as imported (kept for the record)
    addedById: text("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("library_references_group_key_idx").on(t.groupId, t.citationKey),
    index("library_references_group_doi_idx").on(t.groupId, t.doi),
    index("library_references_tenant_group_idx").on(t.tenantId, t.groupId),
  ],
);

export const projectReferences = sqliteTable(
  "project_references",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => libraryReferences.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.referenceId] }), index("project_references_ref_idx").on(t.referenceId)],
);

export const submissionReferences = sqliteTable(
  "submission_references",
  {
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => libraryReferences.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.submissionId, t.referenceId] }), index("submission_references_ref_idx").on(t.referenceId)],
);

// =============================================================
// 10. SYSTEMATIC LITERATURE REVIEWS (Phase 1: topic & protocol)
// Scoped per tenant and research group.
// =============================================================

export const literatureReviews = sqliteTable(
  "literature_reviews",
  {
    id: id(),
    archivedAt: integer("archived_at", {mode:"timestamp"}),
    manuscriptVersion: integer("manuscript_version").notNull().default(0),
    registryId: text("registry_id"),
    protocolSnapshot: text("protocol_snapshot", {mode:"json"}).$type<Record<string,unknown>>(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => researchGroups.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "set null" }),
    handoffManuscriptId: text("handoff_manuscript_id"),
    prismaExceptionNote: text("prisma_exception_note"),
    prismaExceptionSignature: text("prisma_exception_signature"),
    searchesConfirmedAt: integer("searches_confirmed_at", { mode: "timestamp" }),
    searchesConfirmedById: text("searches_confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
    searchesConfirmedSignature: text("searches_confirmed_signature"),
    amendmentReviewedAt: integer("amendment_reviewed_at", { mode: "timestamp" }),
    amendmentReviewedById: text("amendment_reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    amendmentReviewedChangeId: text("amendment_reviewed_change_id"),
    reportingConfirmedAt: integer("reporting_confirmed_at", { mode: "timestamp" }),
    reportingConfirmedById: text("reporting_confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
    reportingConfirmedSignature: text("reporting_confirmed_signature"),
    title: text("title").notNull(),
    topic: text("topic").notNull(),
    titleStyle: text("title_style", { enum: REVIEW_TITLE_STYLES }).notNull().default("descriptive"),
    phase: text("phase", { enum: REVIEW_PHASES }).notNull().default("exploratory"),
    screeningMode: text("screening_mode", { enum: REVIEW_SCREENING_MODES }).notNull().default("single"),
    researchArea: text("research_area"),
    frameworkType: text("framework_type", { enum: REVIEW_FRAMEWORKS }).notNull().default("picoc"),
    frameworkData: text("framework_data", { mode: "json" }).$type<ReviewFrameworkData>().notNull().default({}),
    topicEvaluation: text("topic_evaluation", { mode: "json" }).$type<ReviewTopicEvaluation>().notNull().default({}),
    intendedContribution: text("intended_contribution"),
    contributionTypes: text("contribution_types", { mode: "json" }).$type<string[]>().notNull().default([]),
    objective: text("objective"),
    registryName: text("registry_name"),
    registryUrl: text("registry_url"),
    searchStrategyNotes: text("search_strategy_notes"),
    plannedDatabases: text("planned_databases"),
    extractionVerificationMode: text("extraction_verification_mode", { enum: EXTRACTION_VERIFICATION_MODES })
      .notNull()
      .default("single"),
    extractionPlan: text("extraction_plan"),
    qualityPlan: text("quality_plan"),
    qualityJustification: text("quality_justification"),
    synthesisPlan: text("synthesis_plan"),
    startingPoint: text("starting_point", { enum: REVIEW_STARTING_POINTS }),
    primaryDirectionId: text("primary_direction_id"),
    protocolReadinessVersion: integer("protocol_readiness_version").notNull().default(1),
    extractionTemplate: text("extraction_template"),
    existingReviewDimensions: text("existing_review_dimensions", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    proposedCoverageNote: text("proposed_coverage_note"),
    proposedDimensionCells: text("proposed_dimension_cells", { mode: "json" })
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    // Phase 4: synthesis approach & §27 manuscript outline
    synthesisApproach: text("synthesis_approach", { enum: SYNTHESIS_APPROACHES }).notNull().default("narrative"),
    synthesisRationale: text("synthesis_rationale"),
    manuscriptDraft: text("manuscript_draft", { mode: "json" })
      .$type<ReviewManuscriptDraft>()
      .notNull()
      .default({}),
    enabledFeatures: text("enabled_features", { mode: "json" }).$type<ReviewEnabledFeatures>(),
    topicApprovedById: text("topic_approved_by_id").references(() => users.id, { onDelete: "set null" }),
    topicApprovedAt: integer("topic_approved_at", { mode: "timestamp" }),
    protocolLockedAt: integer("protocol_locked_at", { mode: "timestamp" }),
    protocolLockedById: text("protocol_locked_by_id").references(() => users.id, { onDelete: "set null" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("literature_reviews_tenant_group_idx").on(t.tenantId, t.groupId),
    index("literature_reviews_tenant_phase_idx").on(t.tenantId, t.phase),
  ],
);

export const reviewObjectives = sqliteTable(
  "review_objectives",
  {
    id: id(),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    objective: text("objective").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("review_objectives_review_idx").on(t.reviewId, t.position)],
);

export const reviewQuestions = sqliteTable(
  "review_questions",
  {
    id: id(),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    question: text("question").notNull(),
    evidencePlan: text("evidence_plan"),
    gapIds: text("gap_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("review_questions_review_idx").on(t.reviewId, t.position)],
);

export const reviewCriteria = sqliteTable(
  "review_criteria",
  {
    id: id(),
    domain: text("domain"),
    applicability: text("applicability"),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: REVIEW_CRITERION_KINDS }).notNull(),
    code: text("code").notNull(),
    description: text("description").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("review_criteria_review_kind_idx").on(t.reviewId, t.kind, t.position)],
);

export const reviewProtocolChanges = sqliteTable(
  "review_protocol_changes",
  {
    id: id(),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    whatChanged: text("what_changed").notNull(),
    rationale: text("rationale").notNull(),
    changedById: text("changed_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("review_protocol_changes_review_idx").on(t.reviewId, t.createdAt)],
);

export const reviewChecklists = sqliteTable(
  "review_checklists",
  {
    id: id(),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: REVIEW_CHECKLIST_KINDS }).notNull(),
    itemKey: text("item_key").notNull(),
    label: text("label").notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    note: text("note"),
    position: integer("position").notNull().default(0),
    updatedById: text("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    updatedAt: integer("updated_at", { mode: "timestamp" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("review_checklists_review_kind_idx").on(t.reviewId, t.kind, t.position),
    uniqueIndex("review_checklists_review_kind_key_idx").on(t.reviewId, t.kind, t.itemKey),
  ],
);

// Phase 2: searches, study pool, and screening votes
export const reviewSearches = sqliteTable(
  "review_searches",
  {
    id: id(),
    position: integer("position").notNull().default(0),
    runNumber: integer("run_number").notNull().default(1),
    platform: text("platform"),
    sourceType: text("source_type"),
    automationRemoved: integer("automation_removed").notNull().default(0),
    otherRemoved: integer("other_removed").notNull().default(0),
    coverageFrom: text("coverage_from"),
    coverageTo: text("coverage_to"),
    pressNote: text("press_note"),
    parentSearchId: text("parent_search_id"),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    phase: text("phase", { enum: REVIEW_SEARCH_PHASES }).notNull().default("formal"),
    databaseName: text("database_name").notNull(),
    queryString: text("query_string").notNull(),
    concepts: text("concepts", { mode: "json" }).$type<ReviewSearchConcept[]>().notNull().default([]),
    filtersNote: text("filters_note"),
    searchedAt: integer("searched_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
    recordsRetrieved: integer("records_retrieved").notNull().default(0),
    duplicatesRemoved: integer("duplicates_removed").notNull().default(0),
    pilotCheckNote: text("pilot_check_note"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("review_searches_tenant_review_idx").on(t.tenantId, t.reviewId, t.searchedAt)],
);

export const reviewStudies = sqliteTable(
  "review_studies",
  {
    id: id(),
    reportGroup: text("report_group"),
    resolutionNote: text("resolution_note"),
    resolutionMethod: text("resolution_method", { enum: CONFLICT_RESOLUTION_METHODS }),
    adjudicationRequestedAt: integer("adjudication_requested_at", { mode: "timestamp" }),
    screeningRound: integer("screening_round").notNull().default(1),
    retrievalNote: text("retrieval_note"),
    resolvedById: text("resolved_by_id").references(()=>users.id, {onDelete:"set null"}),
    assignedReviewerId: text("assigned_reviewer_id").references(()=>users.id, {onDelete:"set null"}),
    resolvedAt: integer("resolved_at",{mode:"timestamp"}),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => libraryReferences.id, { onDelete: "cascade" }),
    paperCode: text("paper_code").notNull(),
    pool: text("pool", { enum: REVIEW_STUDY_POOLS }).notNull().default("formal"),
    sourceSearchId: text("source_search_id").references(() => reviewSearches.id, { onDelete: "set null" }),
    discoveryMethod: text("discovery_method", { enum: REVIEW_DISCOVERY_METHODS }).notNull().default("database"),
    seededFromStudyId: text("seeded_from_study_id"),
    isReview: integer("is_review", { mode: "boolean" }).notNull().default(false),
    isFoundational: integer("is_foundational", { mode: "boolean" }).notNull().default(false),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(true),
    studyDesign: text("study_design", { enum: STUDY_DESIGN_TYPES }),
    abstract: text("abstract"),
    readingStatus: text("reading_status", { enum: REVIEW_READING_STATUSES }).notNull().default("not_screened"),
    screeningStage: text("screening_stage", { enum: REVIEW_SCREENING_STAGES }).notNull().default("title_abstract"),
    finalDecision: text("final_decision", { enum: REVIEW_STUDY_DECISIONS }).notNull().default("pending"),
    fullTextStatus: text("full_text_status", { enum: REVIEW_FULL_TEXT_STATUSES }).notNull().default("unknown"),
    exclusionCriterionId: text("exclusion_criterion_id").references(() => reviewCriteria.id, { onDelete: "set null" }),
    exclusionReason: text("exclusion_reason"),
    rqIds: text("rq_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
    // Phase 3: progressive 4-pass reading & Sheet 3 per-study gap notes
    passCompleted: integer("pass_completed").notNull().default(0),
    relevance: text("relevance", { enum: STUDY_RELEVANCE_LEVELS }),
    relevanceReason: text("relevance_reason"),
    authorsLimitations: text("authors_limitations"),
    futureWork: text("future_work"),
    criticalObservation: text("critical_observation"),
    debateEvidence: text("debate_evidence"),
    potentialGap: text("potential_gap"),
    supportingPapersNote: text("supporting_papers_note"),
    // Phase 5: private study PDF upload (tenant-namespaced storage key)
    pdfFileName: text("pdf_file_name"),
    pdfFilePath: text("pdf_file_path"),
    pdfUploadedById: text("pdf_uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    pdfUploadedAt: integer("pdf_uploaded_at", { mode: "timestamp" }),
    addedById: text("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_studies_review_ref_idx").on(t.reviewId, t.referenceId),
    uniqueIndex("review_studies_review_code_idx").on(t.reviewId, t.paperCode),
    index("review_studies_tenant_review_pool_idx").on(t.tenantId, t.reviewId, t.pool, t.finalDecision),
  ],
);

export const reviewScreeningVotes = sqliteTable(
  "review_screening_votes",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    stage: text("stage", { enum: REVIEW_SCREENING_STAGES }).notNull(),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    vote: text("vote", { enum: REVIEW_VOTE_CHOICES }).notNull(),
    criterionId: text("criterion_id").references(() => reviewCriteria.id, { onDelete: "set null" }),
    reason: text("reason"),
    evidenceLocation: text("evidence_location"),
    decidedAt: integer("decided_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_screening_votes_unique_idx").on(t.studyId, t.stage, t.reviewerId),
    index("review_screening_votes_tenant_review_idx").on(t.tenantId, t.reviewId, t.stage),
  ],
);

// Phase 3: technical data extraction, existing-review matrix & gap verification
export const reviewExtractionFields = sqliteTable(
  "review_extraction_fields",
  {
    id: id(),
    instructions: text("instructions"),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    readingPass: integer("reading_pass").notNull().default(2),
    fieldType: text("field_type", { enum: EXTRACTION_FIELD_TYPES }).notNull().default("text"),
    options: text("options", { mode: "json" }).$type<string[]>().notNull().default([]),
    isStarter: integer("is_starter", { mode: "boolean" }).notNull().default(false),
    isComparisonContext: integer("is_comparison_context", { mode: "boolean" }).notNull().default(false),
    rqId: text("rq_id").references(() => reviewQuestions.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_extraction_fields_review_key_idx").on(t.reviewId, t.key),
    index("review_extraction_fields_tenant_review_idx").on(t.tenantId, t.reviewId, t.position),
  ],
);

export const reviewExtractionValues = sqliteTable(
  "review_extraction_values",
  {
    id: id(),
    revision: integer("revision").notNull().default(1),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    fieldId: text("field_id")
      .notNull()
      .references(() => reviewExtractionFields.id, { onDelete: "cascade" }),
    status: text("status", { enum: EXTRACTION_VALUE_STATUSES }).notNull().default("empty"),
    value: text("value"),
    unit: text("unit"),
    conditionNote: text("condition_note"),
    sourceLocation: text("source_location"),
    pdfVersionId: text("pdf_version_id").references(() => studyPdfHistory.id, { onDelete: "set null" }),
    isPilot: integer("is_pilot", { mode: "boolean" }).notNull().default(false),
    verificationStatus: text("verification_status", { enum: EXTRACTION_VERIFICATION_STATUSES })
      .notNull()
      .default("unverified"),
    verifiedById: text("verified_by_id").references(() => users.id, { onDelete: "set null" }),
    verifiedAt: integer("verified_at", { mode: "timestamp" }),
    verificationNote: text("verification_note"),
    supersededAt: integer("superseded_at", { mode: "timestamp" }),
    updatedById: text("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_extraction_values_study_field_idx").on(t.studyId, t.fieldId),
    index("review_extraction_values_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewExistingReviews = sqliteTable(
  "review_existing_reviews",
  {
    id: id(),
    position: integer("position").notNull().default(0),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id").references(() => reviewStudies.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    authorsYear: text("authors_year").notNull(),
    reviewType: text("review_type", { enum: EXISTING_REVIEW_TYPES }).notNull().default("systematic_review"),
    publicationYear: integer("publication_year"),
    coverageStartYear: integer("coverage_start_year"),
    coverageEndYear: integer("coverage_end_year"),
    databasesSearched: text("databases_searched"),
    criteriaSummary: text("criteria_summary"),
    limitations: text("limitations"),
    overlapDecision: text("overlap_decision", { enum: OVERLAP_DECISIONS }).notNull().default("omits_dimension"),
    matrixCells: text("matrix_cells", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    evidenceNotes: text("evidence_notes", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    contributionNote: text("contribution_note"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("review_existing_reviews_tenant_review_idx").on(t.tenantId, t.reviewId)],
);

export const reviewGaps = sqliteTable(
  "review_gaps",
  {
    id: id(),
    position: integer("position").notNull().default(0),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    cautiousFormulation: text("cautious_formulation"),
    debateSignal: text("debate_signal"),
    previousReviewsChecked: text("previous_reviews_checked"),
    importanceNote: text("importance_note"),
    scopeNote: text("scope_note"),
    directionId: text("direction_id"),
    validationStage: text("validation_stage", { enum: GAP_VALIDATION_STAGES }).notNull().default("exploratory"),
    formalOutcome: text("formal_outcome", { enum: GAP_FORMAL_OUTCOMES }),
    unresolvedQuestions: text("unresolved_questions"),
    sourceEvidenceId: text("source_evidence_id"),
    status: text("status", { enum: GAP_STATUSES }).notNull().default("candidate"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("review_gaps_tenant_review_idx").on(t.tenantId, t.reviewId)],
);

export const reviewGapLinks = sqliteTable(
  "review_gap_links",
  {
    id: id(),
    position: integer("position").notNull().default(0),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    gapId: text("gap_id")
      .notNull()
      .references(() => reviewGaps.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    stance: text("stance", { enum: GAP_LINK_STANCES }).notNull().default("supports"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_gap_links_unique_idx").on(t.gapId, t.studyId, t.stance),
    index("review_gap_links_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

// Phase 4: quality appraisal, interactive taxonomy & target venues (Option C)
export const reviewQualityCriteria = sqliteTable(
  "review_quality_criteria",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    question: text("question").notNull(),
    guidance: text("guidance"),
    applicableDesigns: text("applicable_designs", { mode: "json" }).$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_quality_criteria_review_code_idx").on(t.reviewId, t.code),
    index("review_quality_criteria_tenant_review_idx").on(t.tenantId, t.reviewId, t.position),
  ],
);

export const reviewQualityAssessments = sqliteTable(
  "review_quality_assessments",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    criterionId: text("criterion_id")
      .notNull()
      .references(() => reviewQualityCriteria.id, { onDelete: "cascade" }),
    judgment: text("judgment", { enum: QUALITY_JUDGMENTS }).notNull().default("unclear"),
    note: text("note"),
    evidenceLocation: text("evidence_location"),
    pdfVersionId: text("pdf_version_id").references(() => studyPdfHistory.id, { onDelete: "set null" }),
    assessedById: text("assessed_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_quality_assessments_study_crit_idx").on(t.studyId, t.criterionId),
    index("review_quality_assessments_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewTaxonomyNodes = sqliteTable(
  "review_taxonomy_nodes",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    description: text("description"),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("review_taxonomy_nodes_tenant_review_idx").on(t.tenantId, t.reviewId, t.position)],
);

export const reviewStudyTaxonomy = sqliteTable(
  "review_study_taxonomy",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    nodeId: text("node_id")
      .notNull()
      .references(() => reviewTaxonomyNodes.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.studyId, t.nodeId] }),
    index("review_study_taxonomy_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewTargetVenues = sqliteTable(
  "review_target_venues",
  {
    id: id(),
    position: integer("position").notNull().default(0),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    venueId: text("venue_id").references(() => venues.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    venueType: text("venue_type"),
    website: text("website"),
    acceptsReviews: text("accepts_reviews", { enum: VENUE_REVIEW_POLICIES }).notNull().default("unknown"),
    scopeFit: text("scope_fit"),
    indexingStatus: text("indexing_status"),
    feeNote: text("fee_note"),
    methodExpectations: text("method_expectations"),
    authorGuidelinesUrl: text("author_guidelines_url"),
    status: text("status", { enum: TARGET_VENUE_STATUSES }).notNull().default("candidate"),
    notes: text("notes"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("review_target_venues_tenant_review_idx").on(t.tenantId, t.reviewId)],
);

// =============================================================
// RELATIONS
// These don't change the database. They tell Drizzle how tables
// connect so we can write queries like
//   db.query.projects.findMany({ with: { tasks: true } })
// =============================================================

export const tenantsRelations = relations(tenants, ({ one, many }) => ({
  createdBy: one(users, {
    fields: [tenants.createdById],
    references: [users.id],
  }),
  memberships: many(tenantMemberships),
  invites: many(tenantInvites),
  groups: many(researchGroups),
  projects: many(projects),
  venues: many(venues),
  submissions: many(submissions),
  reviews: many(literatureReviews),
}));

export const tenantMembershipsRelations = relations(tenantMemberships, ({ one }) => ({
  tenant: one(tenants, {
    fields: [tenantMemberships.tenantId],
    references: [tenants.id],
  }),
  user: one(users, {
    fields: [tenantMemberships.userId],
    references: [users.id],
  }),
}));

export const tenantInvitesRelations = relations(tenantInvites, ({ one }) => ({
  tenant: one(tenants, {
    fields: [tenantInvites.tenantId],
    references: [tenants.id],
  }),
  invitedBy: one(users, {
    fields: [tenantInvites.invitedById],
    references: [users.id],
  }),
}));

export const usersRelations = relations(users, ({ many }) => ({
  tenantMemberships: many(tenantMemberships),
  supervisedGroups: many(researchGroups),
  groupMemberships: many(groupMembers),
  projectMemberships: many(projectMembers),
  assignedTasks: many(tasks, { relationName: "assignee" }),
  notifications: many(notifications),
}));

export const researchGroupsRelations = relations(researchGroups, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [researchGroups.tenantId],
    references: [tenants.id],
  }),
  supervisor: one(users, {
    fields: [researchGroups.supervisorId],
    references: [users.id],
  }),
  members: many(groupMembers),
  invites: many(groupInvites),
  projects: many(projects),
  submissions: many(submissions),
  reviews: many(literatureReviews),
}));

export const groupMembersRelations = relations(groupMembers, ({ one }) => ({
  group: one(researchGroups, {
    fields: [groupMembers.groupId],
    references: [researchGroups.id],
  }),
  user: one(users, { fields: [groupMembers.userId], references: [users.id] }),
}));

export const groupInvitesRelations = relations(groupInvites, ({ one }) => ({
  tenant: one(tenants, {
    fields: [groupInvites.tenantId],
    references: [tenants.id],
  }),
  group: one(researchGroups, {
    fields: [groupInvites.groupId],
    references: [researchGroups.id],
  }),
  invitedBy: one(users, {
    fields: [groupInvites.invitedById],
    references: [users.id],
  }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [projects.tenantId],
    references: [tenants.id],
  }),
  group: one(researchGroups, {
    fields: [projects.groupId],
    references: [researchGroups.id],
  }),
  createdBy: one(users, {
    fields: [projects.createdById],
    references: [users.id],
  }),
  members: many(projectMembers),
  milestones: many(milestones),
  tasks: many(tasks),
  submissions: many(submissions),
  reviews: many(literatureReviews),
}));

export const projectMembersRelations = relations(projectMembers, ({ one }) => ({
  project: one(projects, {
    fields: [projectMembers.projectId],
    references: [projects.id],
  }),
  user: one(users, { fields: [projectMembers.userId], references: [users.id] }),
}));

export const milestonesRelations = relations(milestones, ({ one, many }) => ({
  project: one(projects, {
    fields: [milestones.projectId],
    references: [projects.id],
  }),
  tasks: many(tasks),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  project: one(projects, {
    fields: [tasks.projectId],
    references: [projects.id],
  }),
  milestone: one(milestones, {
    fields: [tasks.milestoneId],
    references: [milestones.id],
  }),
  assignee: one(users, {
    fields: [tasks.assigneeId],
    references: [users.id],
    relationName: "assignee",
  }),
  comments: many(comments),
}));

export const venuesRelations = relations(venues, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [venues.tenantId],
    references: [tenants.id],
  }),
  submissions: many(submissions),
  targetReviews: many(reviewTargetVenues),
}));

export const submissionsRelations = relations(submissions, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [submissions.tenantId],
    references: [tenants.id],
  }),
  group: one(researchGroups, {
    fields: [submissions.groupId],
    references: [researchGroups.id],
  }),
  project: one(projects, {
    fields: [submissions.projectId],
    references: [projects.id],
  }),
  venue: one(venues, {
    fields: [submissions.venueId],
    references: [venues.id],
  }),
  correspondingAuthor: one(users, {
    fields: [submissions.correspondingAuthorId],
    references: [users.id],
  }),
  authors: many(submissionAuthors),
  versions: many(manuscriptVersions),
  decisions: many(reviewDecisions),
  comments: many(comments),
  reviews: many(literatureReviews),
}));

export const submissionAuthorsRelations = relations(submissionAuthors, ({ one }) => ({
  submission: one(submissions, {
    fields: [submissionAuthors.submissionId],
    references: [submissions.id],
  }),
  user: one(users, {
    fields: [submissionAuthors.userId],
    references: [users.id],
  }),
}));

export const manuscriptVersionsRelations = relations(manuscriptVersions, ({ one }) => ({
  submission: one(submissions, {
    fields: [manuscriptVersions.submissionId],
    references: [submissions.id],
  }),
  uploadedBy: one(users, {
    fields: [manuscriptVersions.uploadedById],
    references: [users.id],
  }),
}));

export const reviewDecisionsRelations = relations(reviewDecisions, ({ one }) => ({
  submission: one(submissions, {
    fields: [reviewDecisions.submissionId],
    references: [submissions.id],
  }),
}));

export const commentsRelations = relations(comments, ({ one }) => ({
  author: one(users, { fields: [comments.authorId], references: [users.id] }),
  task: one(tasks, { fields: [comments.taskId], references: [tasks.id] }),
  submission: one(submissions, {
    fields: [comments.submissionId],
    references: [submissions.id],
  }),
  review: one(literatureReviews, {
    fields: [comments.reviewId],
    references: [literatureReviews.id],
  }),
  reviewStudy: one(reviewStudies, {
    fields: [comments.reviewStudyId],
    references: [reviewStudies.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  tenant: one(tenants, { fields: [notifications.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  tenant: one(tenants, { fields: [activityLogs.tenantId], references: [tenants.id] }),
  actor: one(users, { fields: [activityLogs.actorId], references: [users.id] }),
}));

export const literatureReviewsRelations = relations(literatureReviews, ({ one, many }) => ({
  tenant: one(tenants, { fields: [literatureReviews.tenantId], references: [tenants.id] }),
  group: one(researchGroups, { fields: [literatureReviews.groupId], references: [researchGroups.id] }),
  project: one(projects, { fields: [literatureReviews.projectId], references: [projects.id] }),
  submission: one(submissions, { fields: [literatureReviews.submissionId], references: [submissions.id] }),
  createdBy: one(users, { fields: [literatureReviews.createdById], references: [users.id] }),
  objectives: many(reviewObjectives),
  questions: many(reviewQuestions),
  criteria: many(reviewCriteria),
  protocolChanges: many(reviewProtocolChanges),
  checklists: many(reviewChecklists),
  searches: many(reviewSearches),
  studies: many(reviewStudies),
  screeningVotes: many(reviewScreeningVotes),
  extractionFields: many(reviewExtractionFields),
  extractionValues: many(reviewExtractionValues),
  existingReviews: many(reviewExistingReviews),
  gaps: many(reviewGaps),
  gapLinks: many(reviewGapLinks),
  qualityCriteria: many(reviewQualityCriteria),
  qualityAssessments: many(reviewQualityAssessments),
  taxonomyNodes: many(reviewTaxonomyNodes),
  studyTaxonomy: many(reviewStudyTaxonomy),
  targetVenues: many(reviewTargetVenues),
  comments: many(comments),
}));

export const reviewObjectivesRelations = relations(reviewObjectives, ({ one }) => ({
  review: one(literatureReviews, { fields: [reviewObjectives.reviewId], references: [literatureReviews.id] }),
}));

export const reviewQuestionsRelations = relations(reviewQuestions, ({ one }) => ({
  review: one(literatureReviews, { fields: [reviewQuestions.reviewId], references: [literatureReviews.id] }),
}));

export const reviewCriteriaRelations = relations(reviewCriteria, ({ one }) => ({
  review: one(literatureReviews, { fields: [reviewCriteria.reviewId], references: [literatureReviews.id] }),
}));

export const reviewProtocolChangesRelations = relations(reviewProtocolChanges, ({ one }) => ({
  review: one(literatureReviews, { fields: [reviewProtocolChanges.reviewId], references: [literatureReviews.id] }),
  changedBy: one(users, { fields: [reviewProtocolChanges.changedById], references: [users.id] }),
}));

export const reviewChecklistsRelations = relations(reviewChecklists, ({ one }) => ({
  review: one(literatureReviews, { fields: [reviewChecklists.reviewId], references: [literatureReviews.id] }),
  updatedBy: one(users, { fields: [reviewChecklists.updatedById], references: [users.id] }),
}));

export const reviewSearchesRelations = relations(reviewSearches, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewSearches.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewSearches.reviewId], references: [literatureReviews.id] }),
  createdBy: one(users, { fields: [reviewSearches.createdById], references: [users.id] }),
  studies: many(reviewStudies),
}));

export const reviewStudiesRelations = relations(reviewStudies, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewStudies.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewStudies.reviewId], references: [literatureReviews.id] }),
  reference: one(libraryReferences, { fields: [reviewStudies.referenceId], references: [libraryReferences.id] }),
  sourceSearch: one(reviewSearches, { fields: [reviewStudies.sourceSearchId], references: [reviewSearches.id] }),
  exclusionCriterion: one(reviewCriteria, { fields: [reviewStudies.exclusionCriterionId], references: [reviewCriteria.id] }),
  addedBy: one(users, { fields: [reviewStudies.addedById], references: [users.id] }),
  votes: many(reviewScreeningVotes),
  extractionValues: many(reviewExtractionValues),
  existingReviews: many(reviewExistingReviews),
  gapLinks: many(reviewGapLinks),
  qualityAssessments: many(reviewQualityAssessments),
  taxonomyLinks: many(reviewStudyTaxonomy),
  comments: many(comments),
}));

export const reviewScreeningVotesRelations = relations(reviewScreeningVotes, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewScreeningVotes.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewScreeningVotes.reviewId], references: [literatureReviews.id] }),
  study: one(reviewStudies, { fields: [reviewScreeningVotes.studyId], references: [reviewStudies.id] }),
  reviewer: one(users, { fields: [reviewScreeningVotes.reviewerId], references: [users.id] }),
  criterion: one(reviewCriteria, { fields: [reviewScreeningVotes.criterionId], references: [reviewCriteria.id] }),
}));

export const reviewExtractionFieldsRelations = relations(reviewExtractionFields, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewExtractionFields.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewExtractionFields.reviewId], references: [literatureReviews.id] }),
  rq: one(reviewQuestions, { fields: [reviewExtractionFields.rqId], references: [reviewQuestions.id] }),
  values: many(reviewExtractionValues),
}));

export const reviewExtractionValuesRelations = relations(reviewExtractionValues, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewExtractionValues.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewExtractionValues.reviewId], references: [literatureReviews.id] }),
  study: one(reviewStudies, { fields: [reviewExtractionValues.studyId], references: [reviewStudies.id] }),
  field: one(reviewExtractionFields, { fields: [reviewExtractionValues.fieldId], references: [reviewExtractionFields.id] }),
  updatedBy: one(users, { fields: [reviewExtractionValues.updatedById], references: [users.id] }),
}));

export const reviewExistingReviewsRelations = relations(reviewExistingReviews, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewExistingReviews.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewExistingReviews.reviewId], references: [literatureReviews.id] }),
  study: one(reviewStudies, { fields: [reviewExistingReviews.studyId], references: [reviewStudies.id] }),
  createdBy: one(users, { fields: [reviewExistingReviews.createdById], references: [users.id] }),
}));

export const reviewGapsRelations = relations(reviewGaps, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewGaps.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewGaps.reviewId], references: [literatureReviews.id] }),
  createdBy: one(users, { fields: [reviewGaps.createdById], references: [users.id] }),
  links: many(reviewGapLinks),
}));

export const reviewGapLinksRelations = relations(reviewGapLinks, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewGapLinks.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewGapLinks.reviewId], references: [literatureReviews.id] }),
  gap: one(reviewGaps, { fields: [reviewGapLinks.gapId], references: [reviewGaps.id] }),
  study: one(reviewStudies, { fields: [reviewGapLinks.studyId], references: [reviewStudies.id] }),
}));

export const reviewQualityCriteriaRelations = relations(reviewQualityCriteria, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewQualityCriteria.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewQualityCriteria.reviewId], references: [literatureReviews.id] }),
  assessments: many(reviewQualityAssessments),
}));

export const reviewQualityAssessmentsRelations = relations(reviewQualityAssessments, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewQualityAssessments.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewQualityAssessments.reviewId], references: [literatureReviews.id] }),
  study: one(reviewStudies, { fields: [reviewQualityAssessments.studyId], references: [reviewStudies.id] }),
  criterion: one(reviewQualityCriteria, { fields: [reviewQualityAssessments.criterionId], references: [reviewQualityCriteria.id] }),
  assessedBy: one(users, { fields: [reviewQualityAssessments.assessedById], references: [users.id] }),
}));

export const reviewTaxonomyNodesRelations = relations(reviewTaxonomyNodes, ({ one, many }) => ({
  tenant: one(tenants, { fields: [reviewTaxonomyNodes.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewTaxonomyNodes.reviewId], references: [literatureReviews.id] }),
  studies: many(reviewStudyTaxonomy),
}));

export const reviewStudyTaxonomyRelations = relations(reviewStudyTaxonomy, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewStudyTaxonomy.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewStudyTaxonomy.reviewId], references: [literatureReviews.id] }),
  study: one(reviewStudies, { fields: [reviewStudyTaxonomy.studyId], references: [reviewStudies.id] }),
  node: one(reviewTaxonomyNodes, { fields: [reviewStudyTaxonomy.nodeId], references: [reviewTaxonomyNodes.id] }),
}));

export const reviewTargetVenuesRelations = relations(reviewTargetVenues, ({ one }) => ({
  tenant: one(tenants, { fields: [reviewTargetVenues.tenantId], references: [tenants.id] }),
  review: one(literatureReviews, { fields: [reviewTargetVenues.reviewId], references: [literatureReviews.id] }),
  venue: one(venues, { fields: [reviewTargetVenues.venueId], references: [venues.id] }),
  createdBy: one(users, { fields: [reviewTargetVenues.createdById], references: [users.id] }),
}));

// Handy TypeScript types, e.g. `User` = one row of the users table
export type Tenant = typeof tenants.$inferSelect;
export type TenantRole = typeof tenantRoles.$inferSelect;
export type TenantMemberRole = typeof tenantMemberRoles.$inferSelect;
export type GroupPermissionOverride = typeof groupPermissionOverrides.$inferSelect;
export type TenantMembership = typeof tenantMemberships.$inferSelect;
export type TenantInvite = typeof tenantInvites.$inferSelect;
export type TenantStatus = (typeof TENANT_STATUSES)[number];
export type User = typeof users.$inferSelect;
export type ResearchGroup = typeof researchGroups.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Submission = typeof submissions.$inferSelect;
export type Venue = typeof venues.$inferSelect;
export type LiteratureReview = typeof literatureReviews.$inferSelect;
export type ReviewObjective = typeof reviewObjectives.$inferSelect;
export type ReviewQuestion = typeof reviewQuestions.$inferSelect;
export type ReviewCriterion = typeof reviewCriteria.$inferSelect;
export type ReviewProtocolChange = typeof reviewProtocolChanges.$inferSelect;
export type ReviewChecklistItem = typeof reviewChecklists.$inferSelect;
export type ReviewSearch = typeof reviewSearches.$inferSelect;
export type ReviewStudy = typeof reviewStudies.$inferSelect;
export type ReviewScreeningVote = typeof reviewScreeningVotes.$inferSelect;
export type ReviewExtractionField = typeof reviewExtractionFields.$inferSelect;
export type ReviewExtractionValue = typeof reviewExtractionValues.$inferSelect;
export type ReviewExistingReview = typeof reviewExistingReviews.$inferSelect;
export type ReviewGap = typeof reviewGaps.$inferSelect;
export type ReviewGapLink = typeof reviewGapLinks.$inferSelect;
export type ReviewQualityCriterion = typeof reviewQualityCriteria.$inferSelect;
export type ReviewQualityAssessment = typeof reviewQualityAssessments.$inferSelect;
export type ReviewTaxonomyNode = typeof reviewTaxonomyNodes.$inferSelect;
export type ReviewStudyTaxonomy = typeof reviewStudyTaxonomy.$inferSelect;
export type ReviewTargetVenue = typeof reviewTargetVenues.$inferSelect;

// Reviewer-specific observations are separate from the shared consensus tables.
export const reviewObservations = sqliteTable("review_observations", {
  id: id(),
  reviewId: text("review_id").notNull().references(() => literatureReviews.id, { onDelete: "cascade" }),
  studyId: text("study_id").notNull().references(() => reviewStudies.id, { onDelete: "cascade" }),
  reviewerId: text("reviewer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fieldId: text("field_id").references(() => reviewExtractionFields.id, { onDelete: "cascade" }),
  criterionId: text("criterion_id").references(() => reviewQualityCriteria.id, { onDelete: "cascade" }),
  value: text("value").notNull(),
  note: text("note").notNull(),
  unit: text("unit"),
  conditionNote: text("condition_note"),
  sourceLocation: text("source_location"),
  pdfVersionId: text("pdf_version_id").references(() => studyPdfHistory.id, { onDelete: "set null" }),
  isPilot: integer("is_pilot", { mode: "boolean" }).notNull().default(false),
  reconciledAt: integer("reconciled_at", { mode: "timestamp" }),
  reconciledById: text("reconciled_by_id").references(() => users.id, { onDelete: "set null" }),
  reconciliationDisposition: text("reconciliation_disposition", { enum: EXTRACTION_RECONCILIATION_DISPOSITIONS }),
  createdAt: createdAt(),
}, t => [
  uniqueIndex("observation_extraction").on(t.studyId,t.fieldId,t.reviewerId),
  uniqueIndex("observation_quality").on(t.studyId,t.criterionId,t.reviewerId),
  index("observation_review").on(t.reviewId),
]);

export const reviewOutcomes = sqliteTable("review_outcomes", {
  id: id(),
  reviewId: text("review_id").notNull().references(() => literatureReviews.id, { onDelete: "cascade" }),
  studyId: text("study_id").notNull().references(() => reviewStudies.id, { onDelete: "cascade" }),
  metric: text("metric").notNull(),
  value: text("value").notNull(),
  unit: text("unit").notNull(),
  conditionNote: text("condition_note").notNull(),
  quote: text("quote").notNull(),
  page: text("page").notNull(),
  revision: integer("revision").notNull().default(1),
  sourceObservationId: text("source_observation_id"),
  replacesExtractionValueId: text("replaces_extraction_value_id"),
  replacesExtractionRevision: integer("replaces_extraction_revision"),
}, t => [index("outcome_review").on(t.reviewId)]);

export const reviewAnswers = sqliteTable("review_answers", {
  id: id(),
  reviewId: text("review_id").notNull().references(() => literatureReviews.id, { onDelete: "cascade" }),
  questionId: text("question_id").notNull().references(() => reviewQuestions.id, { onDelete: "cascade" }),
  answer: text("answer").notNull(),
  studyIds: text("study_ids",{mode:"json"}).$type<string[]>().notNull(),
  conclusionStatus: text("conclusion_status", { enum: ANSWER_CONCLUSION_STATUSES })
    .notNull()
    .default("answered_with_evidence"),
  certainty: text("certainty").notNull(),
  rationale: text("rationale").notNull(),
  impactStatus: text("impact_status", { enum: IMPACT_REVIEW_STATUSES }).notNull().default("current"),
  impactReason: text("impact_reason"),
  impactFlaggedAt: integer("impact_flagged_at", { mode: "timestamp" }),
  impactReviewedById: text("impact_reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
  impactReviewedAt: integer("impact_reviewed_at", { mode: "timestamp" }),
  revision: integer("revision").notNull().default(1),
}, t => [uniqueIndex("answer_question").on(t.questionId)]);

export const reviewManuscriptVersions = sqliteTable("review_manuscript_versions", {
  id: id(),
  reviewId:text("review_id").notNull().references(()=>literatureReviews.id,{onDelete:"cascade"}),
  version:integer("version").notNull(),
  draft:text("draft",{mode:"json"}).$type<ReviewManuscriptDraft>().notNull(),
  createdById:text("created_by_id").references(()=>users.id,{onDelete:"set null"}),
  createdAt:createdAt(),
},t=>[uniqueIndex("review_manuscript_versions_unique").on(t.reviewId,t.version)]);

// One revocable connector credential per owner and scope. Personal backups never inherit group access.
export const zoteroKeys = sqliteTable("zotero_keys", {
  id: id(),
  owner: text("owner").notNull().references(()=>users.id,{onDelete:"cascade"}),
  scope: text("scope").notNull(),
  digest:text("digest").notNull().unique(),
  sessionVersion:integer("session_version").notNull(),
  createdAt:createdAt(),
  expires:integer("expires",{mode:"timestamp"}).notNull()
}, t=>[uniqueIndex("zotero_owner_scope").on(t.owner,t.scope)]);

export const zoteroFiles = sqliteTable("zotero_files", {
  id:id(),
  owner:text("owner").notNull().references(()=>users.id,{onDelete:"cascade"}),
  groupId:text("group_id").references(()=>researchGroups.id,{onDelete:"cascade"}),
  name:text("name").notNull(),
  personalLibrary: integer("personal_library", { mode: "boolean" }).notNull().default(false),
  size:integer("size").notNull(),
  digest:text("digest").notNull(),
  parts:text("parts",{mode:"json"}).$type<string[]>().notNull().default([]),
  received:integer("received").notNull().default(0),
  createdAt:createdAt(),
},t=>[index("zotero_owner_files").on(t.owner,t.groupId,t.createdAt),index("zotero_group_files").on(t.groupId)]);

// Single platform storage account. Credentials and the file encryption key
// are wrapped separately from the Drive files. Activation is explicit.
export const driveStorage = sqliteTable("drive_storage", {
  id: integer("id").primaryKey(),
  sealed: text("sealed").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
});

export const driveObjects = sqliteTable("drive_objects", {
  path: text("path").primaryKey(),
  fileId: text("file_id").notNull().unique(),
  size: integer("size").notNull(),
  createdAt: createdAt(),
});

export const driveConnections = sqliteTable("drive_connections", {
  id: id(),
  scope: text("scope", { enum: ["individual", "group", "workspace"] }).notNull(),
  scopeId: text("scope_id").notNull(),
  connectedBy: text("connected_by").references(() => users.id, { onDelete: "set null" }),
  googleSubject: text("google_subject").notNull(),
  folderId: text("folder_id").notNull(),
  sealedToken: text("sealed_token"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("drive_connection_scope").on(table.scope, table.scopeId)]);

export const davEntries = sqliteTable("dav_entries", {
  connectionId: text("connection_id").notNull().references(() => driveConnections.id),
  name: text("name").notNull(),
  fileId: text("file_id").notNull(),
  size: integer("size").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
}, (table) => [primaryKey({ columns: [table.connectionId, table.name] })]);

export const STORAGE_MODES = ["individual", "group", "workspace"] as const;

export const workspaceStoragePolicies = sqliteTable("workspace_storage_policies", {
  tenantId: text("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  mode: text("mode", { enum: STORAGE_MODES }).notNull(),
  allowGroupOverride: integer("allow_group_override", { mode: "boolean" }).notNull().default(false),
  allowIndividualOverride: integer("allow_individual_override", { mode: "boolean" }).notNull().default(false),
});

export const groupStoragePolicies = sqliteTable("group_storage_policies", {
  groupId: text("group_id").primaryKey().references(() => researchGroups.id, { onDelete: "cascade" }),
  mode: text("mode", { enum: STORAGE_MODES }).notNull(),
});

export const individualStorageOverrides = sqliteTable("individual_storage_overrides", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.tenantId, table.userId] })]);

export const researchDriveFiles = sqliteTable("research_drive_files", {
  key: text("key").primaryKey(),
  connectionId: text("connection_id").notNull().references(() => driveConnections.id),
  uploadedBy: text("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  fileId: text("file_id").notNull().unique(),
  size: integer("size").notNull(),
  contentType: text("content_type").notNull(),
  createdAt: createdAt(),
  claimedAt: integer("claimed_at", { mode: "timestamp" }),
}, (table) => [index("research_drive_files_connection").on(table.connectionId)]);

export const zoteroDriveUploads = sqliteTable("zotero_drive_uploads", {
  zoteroFileId: text("zotero_file_id").primaryKey().references(() => zoteroFiles.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => driveConnections.id),
  session: text("session").notNull(),
});

export const groupPdfPublications = sqliteTable("group_pdf_publications", {
  fileId: text("file_id").primaryKey().references(() => zoteroFiles.id, { onDelete: "cascade" }),
  requestedAudience: text("requested_audience", { enum: ["registered", "public"] }),
  requestId: text("request_id"),
  audience: text("audience", { enum: ["registered", "public"] }),
  approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
  driveKey: text("drive_key"),
  driveFileId: text("drive_file_id"),
  driveRevisionId: text("drive_revision_id"),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const groupPdfTransfers = sqliteTable("group_pdf_transfers", {
  fileId: text("file_id").primaryKey().references(() => zoteroFiles.id, { onDelete: "cascade" }),
  transferId: text("transfer_id").notNull().unique(),
  kind: text("kind", { enum: ["ownership", "policy"] }).notNull().default("ownership"),
  requestedBy: text("requested_by").references(() => users.id, { onDelete: "cascade" }),
  uploaderId: text("uploader_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipientId: text("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sourceFileId: text("source_file_id").notNull(),
  sourceConnectionId: text("source_connection_id").notNull().references(() => driveConnections.id),
  destinationConnectionId: text("destination_connection_id").references(() => driveConnections.id),
  session: text("session"),
  received: integer("received").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});

export const zoteroBlobMigrations = sqliteTable("zotero_blob_migrations", {
  fileId: text("file_id").primaryKey().references(() => zoteroFiles.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => driveConnections.id),
  sourceParts: text("source_parts", { mode: "json" }).$type<string[]>().notNull(),
  session: text("session"),
  received: integer("received").notNull().default(0),
  verifiedAt: integer("verified_at", { mode: "timestamp" }),
});

export const researchFileMigrations = sqliteTable("research_file_migrations", {
  key: text("key").primaryKey(),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => driveConnections.id),
  size: integer("size").notNull(),
  session: text("session"),
  driveFileId: text("drive_file_id"),
  uploadedBytes: integer("uploaded_bytes").notNull().default(0),
  verifiedBytes: integer("verified_bytes").notNull().default(0),
  completedAt: integer("completed_at", { mode: "timestamp" }),
});

// Personal Studio settings have no review. Resume positions and private drafts
// belong to a review and are deleted with it.
export const reviewWorkspaceState = sqliteTable("review_workspace_state", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reviewId: text("review_id").references(() => literatureReviews.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  value: text("value").notNull(),
  revision: text("revision").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  uniqueIndex("review_workspace_record").on(t.tenantId, t.userId, t.reviewId, t.key),
  uniqueIndex("review_workspace_preference").on(t.tenantId, t.userId, t.key).where(sql`${t.reviewId} is null`),
]);

// Reader records are separate from group bibliographies. A personal item never
// enters a group export until its owner explicitly links its citation.
const readerOwner = () => ({
  tenantId: text("tenant_id").notNull().references(() => tenants.id, {onDelete:"cascade"}),
  owner: text("owner").notNull().references(() => users.id, {onDelete:"cascade"}),
});
export const personalPapers = sqliteTable("personal_papers", {
  id:id(), ...readerOwner(), title:text("title").notNull(), authors:text("authors"), year:integer("year"),
  doi:text("doi"), venue:text("venue"), createdAt:createdAt(),
  zoteroAccount: text("zotero_account"),
  checkedAt: integer("checked_at", {mode:"timestamp"}),
  syncIssue: text("sync_issue"),
  remote:text("remote"), baseline:text("baseline",{mode:"json"}).$type<Record<string,string>>(),
  revision:integer("revision").notNull().default(1),
},t=>[uniqueIndex("personal_remote_key").on(t.tenantId,t.owner,t.remote)]);

export const paperPdfs = sqliteTable("paper_pdfs",{
  id:id(), paperId:text("paper_id").notNull().references(()=>personalPapers.id,{onDelete:"cascade"}),
  fileId:text("file_id").notNull().references(()=>zoteroFiles.id,{onDelete:"cascade"}),
  createdAt:createdAt(),
},t=>[uniqueIndex("paper_file").on(t.paperId,t.fileId)]);

export const readerGrants = sqliteTable("reader_grants", {
  id:id(), attachmentId:text("attachment_id").notNull().references(()=>paperPdfs.id,{onDelete:"cascade"}),
  studyId:text("study_id").notNull().references(()=>reviewStudies.id,{onDelete:"cascade"}),
  groupId:text("group_id").notNull().references(()=>researchGroups.id,{onDelete:"cascade"}),
  createdAt:createdAt(),
},t=>[uniqueIndex("reader_grant").on(t.studyId,t.attachmentId)]);

export const studyPdfHistory = sqliteTable("study_pdf_history",{
  id:id(), studyId:text("study_id").notNull().references(()=>reviewStudies.id,{onDelete:"cascade"}),
  path:text("path").notNull().unique(), name:text("name").notNull(), createdAt:createdAt(),
},t=>[index("pdf_history_study").on(t.studyId)]);

export const readingLists = sqliteTable("reading_lists",{
  ...readerOwner(), paper:text("paper").notNull(), collection:text("collection").notNull().default(""),
  rating:integer("rating").notNull().default(0), version:text("version").notNull().default(""),
  page:integer("page").notNull().default(1),
},t=>[primaryKey({columns:[t.tenantId,t.owner,t.paper]})]);

export const readerNotes = sqliteTable("reader_notes",{
  id:id(), ...readerOwner(), paper:text("paper").notNull(), version:text("version").notNull(),
  page:integer("page").notNull(), quote:text("quote").notNull(), body:text("body").notNull(),
  kind:text("kind",{enum:["bookmark","note","highlight"]}).notNull(), createdAt:createdAt(),
  revision:integer("revision").notNull().default(1),
  remote:text("remote"), baseline:text("baseline"),
},t=>[index("reader_private").on(t.tenantId,t.owner,t.paper),uniqueIndex("reader_remote_note").on(t.tenantId,t.owner,t.remote)]);

export const readerEvidence = sqliteTable("reader_evidence",{
  id:id(), ...readerOwner(), noteId:text("note_id").notNull().references(()=>readerNotes.id,{onDelete:"cascade"}),
  studyId:text("study_id").notNull().references(()=>reviewStudies.id,{onDelete:"cascade"}),
  groupId:text("group_id").notNull().references(()=>researchGroups.id,{onDelete:"cascade"}),
  questionId:text("question_id").references(()=>reviewQuestions.id,{onDelete:"set null"}),
  version:text("version").notNull(), page:integer("page").notNull(), quote:text("quote").notNull(), body:text("body").notNull(),
  revision:integer("revision").notNull(), createdAt:createdAt(),
},t=>[uniqueIndex("evidence_snapshot").on(t.studyId,t.noteId,t.revision),index("evidence_study").on(t.studyId)]);

export const readerDrafts = sqliteTable("reader_drafts", {
  ...readerOwner(),
  paper: text("paper").notNull(),
  version: text("version").notNull(),
  page: integer("page").notNull(),
  body: text("body").notNull(),
  quote: text("quote").notNull(),
  revision: text("revision").notNull(),
}, t => [primaryKey({ columns: [t.tenantId, t.owner, t.paper, t.version] })]);

export const zoteroConnections = sqliteTable("zotero_connections", {
  ...readerOwner(),
  account: text("account").notNull(),
  username: text("username").notNull(),
  sealed: text("sealed").notNull(),
  automatic: integer("automatic", {mode:"boolean"}).notNull().default(true),
  createdAt: createdAt(),
}, t=>[primaryKey({columns:[t.tenantId,t.owner]})]);

// =============================================================
// RELEASE 4: CANDIDATE DIRECTIONS, DIRECTION LINKS,
// DIRECTION-SPECIFIC REVIEW MATRICES & PROTOCOL IMPORTS
// =============================================================

export const reviewDirections = sqliteTable(
  "review_directions",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    problemStatement: text("problem_statement"),
    status: text("status", { enum: DIRECTION_STATUSES }).notNull().default("exploring"),
    selectionRationale: text("selection_rationale"),
    dimensions: text("dimensions", { mode: "json" }).$type<ReviewDirectionAssessment>().notNull().default({}),
    existingReviewDimensions: text("existing_review_dimensions", { mode: "json" }).$type<string[]>(),
    proposedCoverageNote: text("proposed_coverage_note"),
    proposedDimensionCells: text("proposed_dimension_cells", { mode: "json" })
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    position: integer("position").notNull().default(0),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    archivedAt: integer("archived_at", { mode: "timestamp" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("review_directions_tenant_review_status_idx").on(t.tenantId, t.reviewId, t.status),
    index("review_directions_review_pos_idx").on(t.reviewId, t.position),
  ],
);

export const reviewDirectionStudies = sqliteTable(
  "review_direction_studies",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    directionId: text("direction_id")
      .notNull()
      .references(() => reviewDirections.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    relevance: text("relevance", { enum: STUDY_RELEVANCE_LEVELS }),
    observation: text("observation"),
    addedById: text("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_direction_studies_unique_idx").on(t.directionId, t.studyId),
    index("review_direction_studies_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewDirectionExistingReviews = sqliteTable(
  "review_direction_existing_reviews",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    directionId: text("direction_id")
      .notNull()
      .references(() => reviewDirections.id, { onDelete: "cascade" }),
    existingReviewId: text("existing_review_id")
      .notNull()
      .references(() => reviewExistingReviews.id, { onDelete: "cascade" }),
    overlapDecision: text("overlap_decision", { enum: OVERLAP_DECISIONS }).notNull().default("not_assessed"),
    matrixCells: text("matrix_cells", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    evidenceNotes: text("evidence_notes", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    contributionNote: text("contribution_note"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_dir_existing_unique_idx").on(t.directionId, t.existingReviewId),
    index("review_dir_existing_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewProtocolImports = sqliteTable(
  "review_protocol_imports",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    sourceMethod: text("source_method", { enum: PROTOCOL_IMPORT_METHODS }).notNull().default("upload"),
    fileName: text("file_name"),
    filePath: text("file_path"),
    extractedText: text("extracted_text"),
    items: text("items", { mode: "json" }).$type<ProtocolImportItem[]>().notNull().default([]),
    status: text("status", { enum: PROTOCOL_IMPORT_STATUSES }).notNull().default("draft"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("review_protocol_imports_tenant_review_idx").on(t.tenantId, t.reviewId)],
);

export type ReviewDirection = typeof reviewDirections.$inferSelect;
export type ReviewDirectionStudy = typeof reviewDirectionStudies.$inferSelect;
export type ReviewDirectionExistingReview = typeof reviewDirectionExistingReviews.$inferSelect;
export type ReviewProtocolImport = typeof reviewProtocolImports.$inferSelect;

// Release 5: draft import queues, search source occurrences, per-criterion screening checks,
// protocol/retrieval escalations, and conflict consensus discussion messages.
export const reviewImportBatches = sqliteTable(
  "review_import_batches",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    searchId: text("search_id").references(() => reviewSearches.id, { onDelete: "set null" }),
    format: text("format").notNull().default("ris"),
    fileName: text("file_name"),
    pool: text("pool", { enum: REVIEW_STUDY_POOLS }).notNull().default("formal"),
    discoveryMethod: text("discovery_method", { enum: REVIEW_DISCOVERY_METHODS }).notNull().default("database"),
    isReview: integer("is_review", { mode: "boolean" }).notNull().default(false),
    isFoundational: integer("is_foundational", { mode: "boolean" }).notNull().default(false),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(true),
    status: text("status", { enum: IMPORT_BATCH_STATUSES }).notNull().default("draft"),
    records: text("records", { mode: "json" }).$type<ImportBatchRecord[]>().notNull().default([]),
    totalCount: integer("total_count").notNull().default(0),
    releasedNewCount: integer("released_new_count").notNull().default(0),
    releasedLinkedCount: integer("released_linked_count").notNull().default(0),
    releasedPromotedCount: integer("released_promoted_count").notNull().default(0),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    releasedById: text("released_by_id").references(() => users.id, { onDelete: "set null" }),
    releasedAt: integer("released_at", { mode: "timestamp" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [index("review_import_batches_tenant_review_status_idx").on(t.tenantId, t.reviewId, t.status)],
);

export const reviewStudySources = sqliteTable(
  "review_study_sources",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    searchId: text("search_id").references(() => reviewSearches.id, { onDelete: "set null" }),
    importBatchId: text("import_batch_id").references(() => reviewImportBatches.id, { onDelete: "set null" }),
    discoveryMethod: text("discovery_method", { enum: REVIEW_DISCOVERY_METHODS }).notNull().default("database"),
    sourceLabel: text("source_label"),
    externalIdentifier: text("external_identifier"),
    matchKind: text("match_kind", { enum: STUDY_SOURCE_MATCH_KINDS }).notNull().default("initial"),
    addedById: text("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("review_study_sources_tenant_review_study_idx").on(t.tenantId, t.reviewId, t.studyId),
    index("review_study_sources_tenant_review_search_idx").on(t.tenantId, t.reviewId, t.searchId),
  ],
);

export const reviewStudyCriterionChecks = sqliteTable(
  "review_study_criterion_checks",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    criterionId: text("criterion_id")
      .notNull()
      .references(() => reviewCriteria.id, { onDelete: "cascade" }),
    status: text("status", { enum: CRITERION_CHECK_STATUSES }).notNull(),
    evidenceLocation: text("evidence_location"),
    note: text("note"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_study_crit_checks_unique_idx").on(t.studyId, t.reviewerId, t.criterionId),
    index("review_study_crit_checks_tenant_review_study_idx").on(t.tenantId, t.reviewId, t.studyId),
  ],
);

export const reviewScreeningEscalations = sqliteTable(
  "review_screening_escalations",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    stage: text("stage", { enum: REVIEW_SCREENING_STAGES }).notNull(),
    kind: text("kind", { enum: SCREENING_ESCALATION_KINDS }).notNull(),
    status: text("status", { enum: SCREENING_ESCALATION_STATUSES }).notNull().default("open"),
    summary: text("summary").notNull(),
    evidenceLocation: text("evidence_location"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    resolvedById: text("resolved_by_id").references(() => users.id, { onDelete: "set null" }),
    resolutionNote: text("resolution_note"),
    resolvedAt: integer("resolved_at", { mode: "timestamp" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("review_screening_escalations_tenant_review_status_idx").on(t.tenantId, t.reviewId, t.status),
    index("review_screening_escalations_study_status_idx").on(t.studyId, t.status),
  ],
);

export const reviewConflictMessages = sqliteTable(
  "review_conflict_messages",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    stage: text("stage", { enum: REVIEW_SCREENING_STAGES }).notNull(),
    screeningRound: integer("screening_round").notNull().default(1),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CONFLICT_MESSAGE_KINDS }).notNull().default("comment"),
    body: text("body").notNull(),
    proposedResolution: text("proposed_resolution"),
    proposedCriterionId: text("proposed_criterion_id").references(() => reviewCriteria.id, { onDelete: "set null" }),
    proposedRqIds: text("proposed_rq_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("review_conflict_messages_lookup_idx").on(t.tenantId, t.reviewId, t.studyId, t.stage)],
);

export type ReviewImportBatch = typeof reviewImportBatches.$inferSelect;
export type ReviewStudySource = typeof reviewStudySources.$inferSelect;
export type ReviewStudyCriterionCheck = typeof reviewStudyCriterionChecks.$inferSelect;
export type ReviewScreeningEscalation = typeof reviewScreeningEscalations.$inferSelect;
export type ReviewConflictMessage = typeof reviewConflictMessages.$inferSelect;

// Release 6: one-to-many structured findings per RQ with revision-tracked evidence sources & impact review
export const reviewFindings = sqliteTable(
  "review_findings",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    questionId: text("question_id")
      .notNull()
      .references(() => reviewQuestions.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    statement: text("statement").notNull(),
    conditionsNote: text("conditions_note"),
    qualityConcernsNote: text("quality_concerns_note"),
    confidenceLevel: text("confidence_level"),
    confidenceRationale: text("confidence_rationale"),
    impactStatus: text("impact_status", { enum: IMPACT_REVIEW_STATUSES }).notNull().default("current"),
    impactReason: text("impact_reason"),
    impactFlaggedAt: integer("impact_flagged_at", { mode: "timestamp" }),
    impactReviewedById: text("impact_reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    impactReviewedAt: integer("impact_reviewed_at", { mode: "timestamp" }),
    impactReviewNote: text("impact_review_note"),
    revision: integer("revision").notNull().default(1),
    position: integer("position").notNull().default(0),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index("review_findings_tenant_review_rq_idx").on(t.tenantId, t.reviewId, t.questionId, t.position),
    index("review_findings_impact_idx").on(t.tenantId, t.reviewId, t.impactStatus),
  ],
);

export const reviewFindingSources = sqliteTable(
  "review_finding_sources",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    findingId: text("finding_id")
      .notNull()
      .references(() => reviewFindings.id, { onDelete: "cascade" }),
    studyId: text("study_id")
      .notNull()
      .references(() => reviewStudies.id, { onDelete: "cascade" }),
    extractionValueId: text("extraction_value_id").references(() => reviewExtractionValues.id, { onDelete: "set null" }),
    outcomeId: text("outcome_id").references(() => reviewOutcomes.id, { onDelete: "set null" }),
    citedRevision: integer("cited_revision"),
    citedValueSnapshot: text("cited_value_snapshot"),
    stance: text("stance", { enum: FINDING_SOURCE_STANCES }).notNull().default("supporting"),
    pdfVersionId: text("pdf_version_id").references(() => studyPdfHistory.id, { onDelete: "set null" }),
    sourceLocation: text("source_location"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("review_finding_sources_finding_idx").on(t.tenantId, t.reviewId, t.findingId),
    index("review_finding_sources_ext_val_idx").on(t.extractionValueId),
    index("review_finding_sources_study_idx").on(t.studyId),
  ],
);

export type ReviewFinding = typeof reviewFindings.$inferSelect;
export type ReviewFindingSource = typeof reviewFindingSources.$inferSelect;

// Release 7: external manuscript versions, version-scoped PRISMA reporting locations & immutable evidence packages
export const reviewExternalManuscripts = sqliteTable(
  "review_external_manuscripts",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    label: text("label").notNull(),
    externalUrl: text("external_url"),
    fileName: text("file_name"),
    notes: text("notes"),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_ext_ms_review_version_idx").on(t.reviewId, t.versionNumber),
    index("review_ext_ms_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewReportingLocations = sqliteTable(
  "review_reporting_locations",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    externalManuscriptId: text("external_manuscript_id")
      .notNull()
      .references(() => reviewExternalManuscripts.id, { onDelete: "cascade" }),
    itemKey: text("item_key").notNull(),
    location: text("location"),
    confirmed: integer("confirmed", { mode: "boolean" }).notNull().default(false),
    note: text("note"),
    confirmedById: text("confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
    confirmedAt: integer("confirmed_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex("review_reporting_loc_ms_item_idx").on(t.externalManuscriptId, t.itemKey),
    index("review_reporting_loc_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export const reviewEvidencePackages = sqliteTable(
  "review_evidence_packages",
  {
    id: id(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    reviewId: text("review_id")
      .notNull()
      .references(() => literatureReviews.id, { onDelete: "cascade" }),
    packageNumber: integer("package_number").notNull(),
    kind: text("kind", { enum: EVIDENCE_PACKAGE_KINDS }).notNull().default("draft"),
    label: text("label").notNull(),
    externalManuscriptId: text("external_manuscript_id").references(() => reviewExternalManuscripts.id, {
      onDelete: "set null",
    }),
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "set null" }),
    protocolRevision: integer("protocol_revision").notNull().default(0),
    includedCount: integer("included_count").notNull().default(0),
    findingsCount: integer("findings_count").notNull().default(0),
    digest: text("digest").notNull(),
    manifest: text("manifest", { mode: "json" }).$type<EvidencePackageManifest>().notNull(),
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_evidence_pkg_review_num_idx").on(t.reviewId, t.packageNumber),
    index("review_evidence_pkg_tenant_review_idx").on(t.tenantId, t.reviewId),
  ],
);

export type ReviewExternalManuscript = typeof reviewExternalManuscripts.$inferSelect;
export type ReviewReportingLocation = typeof reviewReportingLocations.$inferSelect;
export type ReviewEvidencePackage = typeof reviewEvidencePackages.$inferSelect;
