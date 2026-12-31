// =============================================================
// DISCORD-STYLE PERMISSIONS & ROLE ENGINE (pure TS, isomorphic)
// No DB, next/*, or server-only imports so server actions, pages,
// client UIs, and Node unit tests can all share the exact logic.
// =============================================================

export const PERMISSION_KEYS = [
  // Workspace & administration
  "administrator",
  "manage_workspace",
  "manage_roles",
  "manage_members",
  "view_reports",
  "view_security_log",
  // Research groups
  "view_all_groups",
  "manage_groups",
  "lead_groups",
  "view_group",
  "manage_group",
  // Projects & tasks
  "manage_projects",
  "manage_tasks",
  // Submissions & venues
  "manage_venues",
  "create_submissions",
  "approve_submissions",
  // Systematic reviews (SLR)
  "manage_reviews",
  "contribute_reviews",
  // Library & moderation
  "manage_library",
  "contribute_library",
  "moderate_comments",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_SET = new Set<string>(PERMISSION_KEYS);

export const GROUP_OVERRIDABLE_PERMISSIONS = [
  "view_group",
  "manage_group",
  "manage_projects",
  "manage_tasks",
  "create_submissions",
  "approve_submissions",
  "manage_reviews",
  "contribute_reviews",
  "manage_library",
  "contribute_library",
  "moderate_comments",
] as const satisfies readonly PermissionKey[];

export type GroupPermissionKey = (typeof GROUP_OVERRIDABLE_PERMISSIONS)[number];

export const GROUP_OVERRIDABLE_SET = new Set<string>(GROUP_OVERRIDABLE_PERMISSIONS);

export type PermissionCategory =
  | "workspace"
  | "groups"
  | "projects"
  | "submissions"
  | "reviews"
  | "library";

export type PermissionMeta = {
  key: PermissionKey;
  label: string;
  description: string;
  category: PermissionCategory;
  groupOverridable?: boolean;
  dangerous?: boolean;
};

export const PERMISSION_CATEGORIES: { key: PermissionCategory; label: string; description: string }[] = [
  {
    key: "workspace",
    label: "Workspace & administration",
    description: "Server-wide configuration, member management, roles, reports, and audit logs.",
  },
  {
    key: "groups",
    label: "Research groups",
    description: "Creating, leading, viewing, and administering research groups.",
  },
  {
    key: "projects",
    label: "Projects & tasks",
    description: "Planning research projects, milestones, and kanban task boards.",
  },
  {
    key: "submissions",
    label: "Submissions & venues",
    description: "Managing publication venues and guiding papers through internal approval.",
  },
  {
    key: "reviews",
    label: "Systematic reviews (SLR)",
    description: "Running literature searches, screening studies, locking protocols, and synthesis.",
  },
  {
    key: "library",
    label: "Reference library & moderation",
    description: "Curating BibTeX/RIS references and moderating discussion comments.",
  },
];

export const PERMISSION_META: Record<PermissionKey, PermissionMeta> = {
  administrator: {
    key: "administrator",
    label: "Administrator",
    description: "Full access to every feature and research group, bypassing per-group overrides. Grant carefully.",
    category: "workspace",
    dangerous: true,
  },
  manage_workspace: {
    key: "manage_workspace",
    label: "Manage workspace settings",
    description: "Edit workspace name, logo, join policy, venue types, research areas, and schedule settings.",
    category: "workspace",
  },
  manage_roles: {
    key: "manage_roles",
    label: "Manage roles",
    description: "Create, edit, reorder, and delete roles positioned below your highest role, and assign them.",
    category: "workspace",
    dangerous: true,
  },
  manage_members: {
    key: "manage_members",
    label: "Manage members",
    description: "Invite people, update member profiles, and disable or remove members below your highest role.",
    category: "workspace",
  },
  view_reports: {
    key: "view_reports",
    label: "View workspace reports",
    description: "Access the workspace reports dashboard and export CSV summaries.",
    category: "workspace",
  },
  view_security_log: {
    key: "view_security_log",
    label: "View security log",
    description: "Inspect workspace security events, permission denials, and role audit history.",
    category: "workspace",
  },
  view_all_groups: {
    key: "view_all_groups",
    label: "View all groups",
    description: "See every research group in the workspace without being explicitly added as a member.",
    category: "groups",
  },
  manage_groups: {
    key: "manage_groups",
    label: "Manage all groups",
    description: "Create and delete research groups, reassign supervisors, and move projects across groups.",
    category: "groups",
  },
  lead_groups: {
    key: "lead_groups",
    label: "Lead groups (Supervisor)",
    description: "Eligible to be assigned as a research group's supervisor and manage supervised groups.",
    category: "groups",
  },
  view_group: {
    key: "view_group",
    label: "View group",
    description: "View a research group along with its projects, submissions, reviews, and library.",
    category: "groups",
    groupOverridable: true,
  },
  manage_group: {
    key: "manage_group",
    label: "Manage group",
    description: "Update group details, add/invite/remove group members, view group reports, and configure group overrides.",
    category: "groups",
    groupOverridable: true,
  },
  manage_projects: {
    key: "manage_projects",
    label: "Manage projects",
    description: "Create, edit, and delete projects, milestones, and project team rosters.",
    category: "projects",
    groupOverridable: true,
  },
  manage_tasks: {
    key: "manage_tasks",
    label: "Manage tasks",
    description: "Create, edit, reassign, move, and delete tasks in accessible projects.",
    category: "projects",
    groupOverridable: true,
  },
  manage_venues: {
    key: "manage_venues",
    label: "Manage venues",
    description: "Add, edit, and delete publication venues and conference deadlines.",
    category: "submissions",
  },
  create_submissions: {
    key: "create_submissions",
    label: "Create submissions",
    description: "Start new paper submissions and upload manuscript drafts in accessible groups.",
    category: "submissions",
    groupOverridable: true,
  },
  approve_submissions: {
    key: "approve_submissions",
    label: "Approve & manage submissions",
    description: "Approve papers for external submission, request revisions, manage decisions, and delete drafts.",
    category: "submissions",
    groupOverridable: true,
  },
  manage_reviews: {
    key: "manage_reviews",
    label: "Manage systematic reviews",
    description: "Approve SLR topics, lock or amend protocols, resolve dual-blind conflicts, and delete reviews.",
    category: "reviews",
    groupOverridable: true,
  },
  contribute_reviews: {
    key: "contribute_reviews",
    label: "Contribute to reviews",
    description: "Create SLRs, log searches, screen studies, extract data, appraise quality, and draft synthesis.",
    category: "reviews",
    groupOverridable: true,
  },
  manage_library: {
    key: "manage_library",
    label: "Manage reference library",
    description: "Edit or remove any reference in a group's shared bibliography.",
    category: "library",
    groupOverridable: true,
  },
  contribute_library: {
    key: "contribute_library",
    label: "Contribute to library",
    description: "Add, import (BibTeX/RIS/DOI), and attach references to projects and submissions.",
    category: "library",
    groupOverridable: true,
  },
  moderate_comments: {
    key: "moderate_comments",
    label: "Moderate comments",
    description: "Delete comments written by other members across tasks, submissions, and reviews.",
    category: "library",
    groupOverridable: true,
  },
};

export const ROLE_COLOR_SWATCHES = [
  "#6366f1", // Indigo
  "#d97706", // Amber
  "#059669", // Emerald
  "#2563eb", // Blue
  "#7c3aed", // Violet
  "#e11d48", // Rose
  "#0891b2", // Cyan
  "#ea580c", // Orange
  "#db2777", // Pink
  "#64748b", // Slate
] as const;

export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export function normalizeRoleColor(color: string | null | undefined): string {
  if (color && HEX_COLOR_REGEX.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  return "#6366f1";
}

// Editable starter presets seeded into every new or migrated workspace.
export type StarterRolePreset = {
  systemKey: "admin" | "supervisor" | "researcher";
  name: string;
  description: string;
  color: string;
  position: number;
  isDefault: boolean;
  permissions: PermissionKey[];
};

export const DEFAULT_ROLE_PRESETS: readonly StarterRolePreset[] = [
  {
    systemKey: "admin",
    name: "Admin",
    description: "Full workspace administrator with unrestricted access across all groups and settings.",
    color: "#d97706",
    position: 100,
    isDefault: false,
    permissions: ["administrator"],
  },
  {
    systemKey: "supervisor",
    name: "Supervisor",
    description: "Leads assigned research groups, reviews tasks, approves papers, and manages venues.",
    color: "#059669",
    position: 50,
    isDefault: false,
    permissions: ["lead_groups", "manage_venues"],
  },
  {
    systemKey: "researcher",
    name: "Researcher",
    description: "Default @everyone baseline role for all workspace members.",
    color: "#6366f1",
    position: 0,
    isDefault: true,
    permissions: ["create_submissions", "contribute_reviews", "contribute_library"],
  },
] as const;

export type RoleSummary = {
  id: string;
  name: string;
  color: string;
  position: number;
  isDefault: boolean;
  systemKey?: string | null;
  permissions: PermissionKey[];
};

export type GroupOverrideRule = {
  targetType: "role" | "member";
  targetId: string;
  allow: PermissionKey[];
  deny: PermissionKey[];
};

export function sanitizePermissions(list: readonly string[] | null | undefined): PermissionKey[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<PermissionKey>();
  for (const item of list) {
    if (PERMISSION_SET.has(item)) seen.add(item as PermissionKey);
  }
  return [...seen];
}

export function sanitizeGroupPermissions(list: readonly string[] | null | undefined): GroupPermissionKey[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<GroupPermissionKey>();
  for (const item of list) {
    if (GROUP_OVERRIDABLE_SET.has(item)) seen.add(item as GroupPermissionKey);
  }
  return [...seen];
}

// =============================================================
// WORKSPACE-LEVEL RESOLUTION (Discord base permissions)
// 1. Start with @everyone (isDefault) role permissions.
// 2. Union all explicitly assigned roles.
// 3. If `administrator` is present, grant ALL permissions.
// =============================================================
export function resolveWorkspacePermissions(input: {
  defaultRole?: { permissions: readonly string[] } | null;
  assignedRoles: readonly { permissions: readonly string[]; position: number }[];
}): { permissions: Set<PermissionKey>; highestPosition: number } {
  const perms = new Set<PermissionKey>();
  let highestPosition = 0;

  if (input.defaultRole) {
    for (const p of sanitizePermissions(input.defaultRole.permissions)) {
      perms.add(p);
    }
  }

  for (const role of input.assignedRoles) {
    if (role.position > highestPosition) highestPosition = role.position;
    for (const p of sanitizePermissions(role.permissions)) {
      perms.add(p);
    }
  }

  if (perms.has("administrator")) {
    for (const p of PERMISSION_KEYS) {
      perms.add(p);
    }
  }

  return { permissions: perms, highestPosition };
}

// Group-management permission bundle granted implicitly to a group's
// designated supervisor or workspace-level `manage_groups` holders.
export const GROUP_SUPERVISOR_IMPLICIT_PERMISSIONS: readonly GroupPermissionKey[] = [
  "view_group",
  "manage_group",
  "manage_projects",
  "manage_tasks",
  "create_submissions",
  "approve_submissions",
  "manage_reviews",
  "contribute_reviews",
  "manage_library",
  "contribute_library",
  "moderate_comments",
];

// =============================================================
// GROUP-LEVEL RESOLUTION (Discord channel permission overrides)
// Exact Discord precedence:
//   1. Start with workspace-level permissions.
//   2. If `administrator` → immediately return ALL permissions
//      (cannot be overridden by any group deny).
//   3. Apply structural baseline:
//      - `view_all_groups` → adds `view_group`
//      - `manage_groups` → adds full group management bundle
//      - `isGroupMember` → adds `view_group`
//      - `isGroupSupervisor` → adds full group management bundle
//   4. Apply `@everyone` role override for this group: -deny, +allow
//   5. Apply union of member's assigned role overrides:
//      -(union of denies), then +(union of allows)  [Allow > Deny]
//   6. Apply member-specific override for this group: -deny, +allow
//      [Member override beats all role overrides]
// =============================================================
export function resolveGroupPermissions(input: {
  workspacePermissions: ReadonlySet<PermissionKey>;
  defaultRoleId: string | null;
  assignedRoleIds: ReadonlySet<string> | readonly string[];
  userId: string;
  isGroupMember: boolean;
  isGroupSupervisor: boolean;
  overrides: readonly GroupOverrideRule[];
}): Set<PermissionKey> {
  if (input.workspacePermissions.has("administrator")) {
    return new Set<PermissionKey>(PERMISSION_KEYS);
  }

  const effective = new Set<PermissionKey>(input.workspacePermissions);

  // Structural baseline before overrides
  if (effective.has("view_all_groups") || input.isGroupMember) {
    effective.add("view_group");
  }
  if (effective.has("manage_groups") || input.isGroupSupervisor) {
    for (const p of GROUP_SUPERVISOR_IMPLICIT_PERMISSIONS) {
      effective.add(p);
    }
  }

  if (input.overrides.length === 0) {
    return effective;
  }

  const assignedSet =
    input.assignedRoleIds instanceof Set ? input.assignedRoleIds : new Set<string>(input.assignedRoleIds);

  // Step 4: @everyone role override
  if (input.defaultRoleId) {
    const everyoneOverride = input.overrides.find(
      (o) => o.targetType === "role" && o.targetId === input.defaultRoleId,
    );
    if (everyoneOverride) {
      for (const p of sanitizeGroupPermissions(everyoneOverride.deny)) effective.delete(p);
      for (const p of sanitizeGroupPermissions(everyoneOverride.allow)) effective.add(p);
    }
  }

  // Step 5: Assigned role overrides (all denies first, then all allows)
  const roleDenies = new Set<GroupPermissionKey>();
  const roleAllows = new Set<GroupPermissionKey>();
  for (const ov of input.overrides) {
    if (ov.targetType === "role" && ov.targetId !== input.defaultRoleId && assignedSet.has(ov.targetId)) {
      for (const p of sanitizeGroupPermissions(ov.deny)) roleDenies.add(p);
      for (const p of sanitizeGroupPermissions(ov.allow)) roleAllows.add(p);
    }
  }
  for (const p of roleDenies) effective.delete(p);
  for (const p of roleAllows) effective.add(p);

  // Step 6: Member-specific override (highest priority after administrator)
  const memberOverride = input.overrides.find(
    (o) => o.targetType === "member" && o.targetId === input.userId,
  );
  if (memberOverride) {
    for (const p of sanitizeGroupPermissions(memberOverride.deny)) effective.delete(p);
    for (const p of sanitizeGroupPermissions(memberOverride.allow)) effective.add(p);
  }

  return effective;
}

// Legacy compatibility tier derived from effective workspace permissions.
// Kept in sync on tenant_memberships.role so reports, queries, and legacy
// badges stay consistent with the Discord role engine.
export function deriveLegacyRole(permissions: ReadonlySet<PermissionKey>): "admin" | "supervisor" | "researcher" {
  if (permissions.has("administrator")) return "admin";
  if (permissions.has("lead_groups")) return "supervisor";
  return "researcher";
}

// Fallback permission set when a legacy TenantScope is constructed directly
// in tests without preloaded Discord roles.
export function legacyRoleToPermissions(role: "admin" | "supervisor" | "researcher"): Set<PermissionKey> {
  if (role === "admin") return new Set<PermissionKey>(PERMISSION_KEYS);
  const base: PermissionKey[] = ["create_submissions", "contribute_reviews", "contribute_library"];
  if (role === "supervisor") {
    base.push("lead_groups", "manage_venues");
  }
  return new Set<PermissionKey>(base);
}

// =============================================================
// ROLE HIERARCHY RULES (Discord-style anti-escalation guards)
// =============================================================
export function canManageRolePosition(actor: {
  isAdmin: boolean;
  highestPosition: number;
  targetPosition: number;
  isTargetDefault?: boolean;
}): boolean {
  if (actor.isTargetDefault) {
    // @everyone is at position 0; any manage_roles holder with position > 0 (or admin) can edit its permissions
    return actor.isAdmin || actor.highestPosition > 0;
  }
  if (actor.isAdmin) {
    // Workspace administrators can manage roles below or equal to their highest role
    // (still protected against removing the last active administrator).
    return actor.targetPosition <= actor.highestPosition;
  }
  // Non-admin role managers can ONLY edit/assign roles strictly below their highest role.
  return actor.targetPosition < actor.highestPosition;
}

export function canManageTargetMember(actor: {
  isAdmin: boolean;
  highestPosition: number;
  targetHighestPosition: number;
  targetIsAdmin: boolean;
}): boolean {
  if (actor.isAdmin) {
    return actor.targetHighestPosition <= actor.highestPosition;
  }
  if (actor.targetIsAdmin) return false;
  return actor.targetHighestPosition < actor.highestPosition;
}

export function canGrantPermissions(
  actorPermissions: ReadonlySet<PermissionKey>,
  requestedPermissions: readonly PermissionKey[],
): boolean {
  if (actorPermissions.has("administrator")) return true;
  for (const p of requestedPermissions) {
    if (p === "administrator") return false;
    if (!actorPermissions.has(p)) return false;
  }
  return true;
}

// Check if a user has ANY of the specified workspace permissions.
export function hasAnyPermission(
  permissions: ReadonlySet<PermissionKey>,
  required: readonly PermissionKey[],
): boolean {
  if (permissions.has("administrator")) return true;
  return required.some((p) => permissions.has(p));
}
