// =============================================================
// DATABASE SCHEMA
// Every table in the app is defined here. Drizzle reads this file
// to create the SQL tables (via migrations in the /drizzle folder).
// =============================================================

import { relations } from "drizzle-orm";
import { sqliteTable, text, integer, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";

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

// =============================================================
// 1. USERS
// Everyone who can log in: admins, supervisors and researchers.
// =============================================================
export const users = sqliteTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: USER_ROLES }).notNull().default("researcher"),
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
  // The secret calendar feed link (only its SHA-256 hash; null = no feed)
  calendarTokenHash: text("calendar_token_hash").unique(),
  createdAt: createdAt(),
});

// =============================================================
// 2. RESEARCH GROUPS
// A lab/group led by one supervisor, with many members.
// =============================================================
export const researchGroups = sqliteTable("research_groups", {
  id: id(),
  name: text("name").notNull(),
  description: text("description"),
  supervisorId: text("supervisor_id")
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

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

// Invitations sent by email to join a group
export const groupInvites = sqliteTable("group_invites", {
  id: id(),
  groupId: text("group_id")
    .notNull()
    .references(() => researchGroups.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  invitedById: text("invited_by_id")
    .notNull()
    .references(() => users.id),
  status: text("status", { enum: INVITE_STATUSES }).notNull().default("pending"),
  createdAt: createdAt(),
});

// =============================================================
// 3. PROJECTS, MILESTONES, TASKS
// =============================================================
export const projects = sqliteTable("projects", {
  id: id(),
  groupId: text("group_id")
    .notNull()
    .references(() => researchGroups.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status", { enum: PROJECT_STATUSES }).notNull().default("planning"),
    researchArea: text("research_area"), // optional tag from the admin's list in app_settings
  startDate: integer("start_date", { mode: "timestamp" }),
  endDate: integer("end_date", { mode: "timestamp" }),
  createdById: text("created_by_id")
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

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

// A journal or conference that papers can be sent to
export const venues = sqliteTable("venues", {
  id: id(),
  name: text("name").notNull(),
  type: text("type").notNull(), // one of the venue types in app_settings
  publisher: text("publisher"),
  quartile: text("quartile", { enum: QUARTILES }),
  url: text("url"),
  deadline: integer("deadline", { mode: "timestamp" }), // mainly for conferences
  createdAt: createdAt(),
});

// One paper going through the publication pipeline
export const submissions = sqliteTable(
  "submissions",
  {
    id: id(),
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
    researchArea: text("research_area"), // optional tag from the admin's list in app_settings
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
  (t) => [index("submissions_group_status_idx").on(t.groupId, t.status)],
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

// Feedback thread. A comment belongs to EITHER a task OR a submission.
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
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("comments_task_idx").on(t.taskId), index("comments_submission_idx").on(t.submissionId)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    link: text("link"), // page to open when the notification is clicked
    read: integer("read", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  // The bell counts unread rows for one user on every page, so index both columns
  (t) => [index("notifications_user_read_idx").on(t.userId, t.read)],
);

// "Who did what, when" — shown as a history feed
export const activityLogs = sqliteTable(
  "activity_logs",
  {
    id: id(),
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
  "password_changed",
  "password_change_failed",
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
] as const;

// Security log, shown to admins on /admin/security. Written only on
// failures and admin actions, so normal requests never pay for it.
// user_id is plain text (no foreign key) so the log survives a deleted account.
export const securityEvents = sqliteTable(
  "security_events",
  {
    id: id(),
    type: text("type", { enum: SECURITY_EVENT_TYPES }).notNull(),
    userId: text("user_id"), // who did it (null if not logged in)
    email: text("email"), // e.g. the email typed into the login form
    ip: text("ip"),
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [index("security_events_created_idx").on(t.createdAt)],
);

// =============================================================
// 7. APP SETTINGS — exactly one row (id = 1), edited on /admin/settings.
// Lists are stored as JSON text, e.g. '["journal","conference"]'.
// Task statuses and priorities are NOT settings: the workflow depends on them.
// =============================================================
export const appSettings = sqliteTable("app_settings", {
  id: integer("id").primaryKey(),
  labName: text("lab_name").notNull().default("ResearchHub"),
  labDescription: text("lab_description"),
  logoKey: text("logo_key"), // file key in storage.ts, e.g. settings/logo-<random>.png
  logoType: text("logo_type"), // image/png, image/jpeg or image/webp
  accentColor: text("accent_color", { enum: ACCENT_COLORS }).notNull().default("indigo"),
  registrationMode: text("registration_mode", { enum: REGISTRATION_MODES }).notNull().default("open"),
  allowedDomains: text("allowed_domains", { mode: "json" }).$type<string[]>().notNull().default([]),
  venueTypes: text("venue_types", { mode: "json" }).$type<string[]>().notNull().default(["journal", "conference"]),
  researchAreas: text("research_areas", { mode: "json" }).$type<string[]>().notNull().default([]),
  deadlineWarningDays: integer("deadline_warning_days").notNull().default(30),
  // First day of the week on /calendar (0 = Sunday ... 6 = Saturday)
  weekStartsOn: integer("week_starts_on").notNull().default(6),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
});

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
// RELATIONS
// These don't change the database. They tell Drizzle how tables
// connect so we can write queries like
//   db.query.projects.findMany({ with: { tasks: true } })
// =============================================================

export const usersRelations = relations(users, ({ many }) => ({
  supervisedGroups: many(researchGroups),
  groupMemberships: many(groupMembers),
  projectMemberships: many(projectMembers),
  assignedTasks: many(tasks, { relationName: "assignee" }),
  notifications: many(notifications),
}));

export const researchGroupsRelations = relations(researchGroups, ({ one, many }) => ({
  supervisor: one(users, {
    fields: [researchGroups.supervisorId],
    references: [users.id],
  }),
  members: many(groupMembers),
  invites: many(groupInvites),
  projects: many(projects),
  submissions: many(submissions),
}));

export const groupMembersRelations = relations(groupMembers, ({ one }) => ({
  group: one(researchGroups, {
    fields: [groupMembers.groupId],
    references: [researchGroups.id],
  }),
  user: one(users, { fields: [groupMembers.userId], references: [users.id] }),
}));

export const groupInvitesRelations = relations(groupInvites, ({ one }) => ({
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

export const venuesRelations = relations(venues, ({ many }) => ({
  submissions: many(submissions),
}));

export const submissionsRelations = relations(submissions, ({ one, many }) => ({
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
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  actor: one(users, { fields: [activityLogs.actorId], references: [users.id] }),
}));

// Handy TypeScript types, e.g. `User` = one row of the users table
export type User = typeof users.$inferSelect;
export type ResearchGroup = typeof researchGroups.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Submission = typeof submissions.$inferSelect;
export type Venue = typeof venues.$inferSelect;
