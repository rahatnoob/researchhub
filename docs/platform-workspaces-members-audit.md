# Platform, Workspaces, Users & Members

## Implementation and verification

The findings below describe the original audit. The changes are in the workspace and covered by [platform management scenarios](../tests/e2e/platform-management.spec.ts) and the [tenancy suite](../tests/e2e/tenancy.spec.ts).

| Area | Implemented behavior |
| --- | --- |
| Platform | Filter and page through security events by type, workspace, actor or affected email and inclusive UTC dates. Primary workspace selection flags missing administrators. |
| Workspaces | Renames preserve old dashboard and join URLs. Paused labs hide unavailable shortcuts. Reactivation requires an active admin. The permanent deletion form shows affected counts and explains suspension. Workspace cards link to the matching Account controls. |
| Global Users | See suspended memberships and account deletion blockers. Choose a workspace explicitly, inspect current access and confirm restoration. Both role editors protect sole admins and active supervisors. |
| Members | Distinguish local disablement from global account unavailability. Copy an absolute join link and see clipboard failures. People with no accessible lab get recovery guidance. |
| Invitations | Replace a pending email or role, preview a batch of up to 30 addresses with one role, and retry failed recipients. Overlapping group and workspace offers can be accepted together or individually. |
| Directories | Workspaces, Global Users and Members support text search, structured filters and 25 rows per page. Search resets paging and preserves filters. |

### Rollout

Apply [migration 0017](../drizzle/0017_workspace_access.sql) before running the new application. It adds a workspace alias table and a nullable reference to a pending role offer. Earlier slugs cannot be inferred retroactively. The migration does not grant roles to existing members. If a pre-upgrade group join left an outstanding role invitation, an administrator should verify the intended role in Members.

The browser suite uses isolated SQLite databases and a local email outbox. Use the standard Turbopack build so the configured Tailwind loader runs. Set `PW_NO_APP_URL=1` for the standalone join-link fallback test.

### Verification results

- 43 Chromium scenarios passed in the combined platform, tenancy, account and authorization run. Two additional Chromium scenarios passed without a configured application URL, including copying the join URL into a fresh browser.
- All 24 tenancy data-layer tests passed, including upgrade simulations from earlier schema versions.
- The production Turbopack build passed. Browser checks used the built application with test-only integrations.

## Original audit

P1 covers incorrect access or blocked onboarding. P2 covers misleading actions and recovery problems. P3 covers efficiency improvements. Priorities reflect likely impact. Usage frequency is unknown.

## P1 — Keep access decisions consistent

### 1. Global Users can undo workspace safeguards

**Global Users → Edit → Assign to workspace** defaults to the first active workspace and Researcher. Saving an existing membership overwrites its role and enables it. Members blocks demoting the last active admin or demoting a group supervisor to researcher. The platform form skips both checks. Assign as admin on the workspace list also silently restores disabled memberships.

Show the current role and status after workspace selection. Require an explicit restore decision. Use the same transactional role checks for both screens and link blocked changes to the relevant handoff.

**Check** — Try both demotions from each screen. Confirm the previous role survives. Change a disabled member’s role and confirm access stays disabled unless explicitly restored.

[Assignment form](../src/app/platform/users/user-forms.tsx) · [Global action](../src/app/platform/users/actions.ts) · [Members action](../src/app/t/[slug]/admin/users/actions.ts) · [Admin assignment](../src/app/platform/tenants/actions.ts)

### 2. Invitation order changes the role a new member receives

Send one person both a Supervisor workspace invitation and a group invitation in the same lab. Accepting the group first creates a Researcher membership and consumes only the group invitation. The workspace invitation still appears, but accepting it returns “You are already a member of this workspace.” Accepting the workspace first preserves Supervisor.

Group invitations by workspace and offer an explicit combined acceptance showing the proposed role. If the person accepts only the group, let them resolve the workspace offer separately after rechecking its validity. Avoid silently elevating access.

**Check** — Exercise both orders, group-only acceptance, and a revoked or expired workspace offer. Verify the role and pending lists for both recipient and admin.

[Invitation list](../src/app/(global)/workspaces/page.tsx) · [Eligibility](../src/lib/tenant-core.ts) · [Group acceptance](../src/lib/tenant-core.ts)

### 3. A suspended workspace can return without an active admin

The global disable check considers only active workspaces. Suspend a lab, disable its sole admin globally, then reactivate it. Reactivation does not check admin coverage. The list can display “No admin” after the fact.

Require an active replacement before reactivation and offer the existing Assign workspace admin control inline. Also flag zero-admin workspaces when choosing a primary workspace.

**Check** — Reactivation explains the blocker, allows replacement, and succeeds once the active admin count is positive.

[Sole-admin check](../src/app/platform/users/actions.ts) · [Status change](../src/app/platform/tenants/actions.ts) · [Admin count](../src/app/platform/tenants/page.tsx)

## P2 — Give people accurate status and a way forward

| Area | What users experience | Recommended change and acceptance check |
| --- | --- | --- |
| [Members](../src/app/t/[slug]/admin/users/page.tsx) | Only local disablement appears. A globally disabled user can look active even though the [platform count](../src/app/platform/tenants/page.tsx) excludes them. | Distinguish account unavailable from membership disabled without exposing private account details. Verify local Enable never implies sign-in is restored while the account is unavailable. |
| [Platform → Workspaces](../src/app/platform/tenants/page.tsx) | In single-tenant mode, a paused secondary workspace still offers Open and Settings to qualifying members. The [route guard](../src/lib/tenant.ts) can send them to a different lab or Platform. | Hide unavailable links and explain how to restore access. Verify they return when multi-tenant mode resumes. |
| [Workspace URL edits](../src/app/platform/tenants/tenant-row-controls.tsx) | An ordinary save changes the slug. [Lookup](../src/lib/tenant-core.ts) uses only the current slug, so old bookmarks and emailed join URLs break. | Preview the change and retain old slugs as reserved redirects. Verify old dashboard and invitation URLs resolve to the same workspace with normal access checks. |
| [Members → Copy join link](../src/app/t/[slug]/admin/users/page.tsx) | When [APP_URL is missing in production](../src/lib/config.ts), the fallback copies only a relative path. With email off, sharing that link is the recommended onboarding path. [Clipboard failures](../src/components/copy-button.tsx) are silent. | Resolve the path against the current browser origin when needed. Test pasting into a fresh browser and show a selectable full URL if copying fails. |
| [Workspaces](../src/app/(global)/workspaces/page.tsx) | [Membership lookup](../src/lib/tenant-core.ts) excludes suspended and disabled memberships. Someone losing their only accessible lab sees the same empty state as a first-time user. | Use “No accessible workspaces” and provide an access-help route. Test new users and returning users separately without disclosing restricted workspace names. |
| [Platform security log](../src/app/platform/security/page.tsx) | Only the latest 100 events for the selected type are available. An older change in one busy workspace can be difficult to investigate. | Add workspace, actor or affected email, date range and pagination. Verify an admin can find the 101st matching event and preserve filters while paging. |

## P3 — Reduce repetitive administration

- **Directory triage.** [Global Users](../src/app/platform/users/page.tsx), [Workspaces](../src/app/platform/tenants/page.tsx) and [Members](../src/app/t/[slug]/admin/users/page.tsx) have text search but no paging or structured filters. Add role and status filters for people, workspace and verification filters for global users, and a missing-admin filter for workspaces. Keep selections in the URL. Verify search and filters work across pages.
- **Cohort onboarding.** [Member invitations](../src/app/t/[slug]/admin/users/invite-member-form.tsx) are one email at a time. Support pasting a list with a preview of roles, duplicates, existing members and pending invites. Show per-address results and retry only failed rows while honoring existing rate limits.
- **Membership management.** [Leave workspace](../src/app/(global)/account/page.tsx) already exists under Account alongside calendar feeds. Link from each workspace card to the corresponding account controls. Preserve sole-admin and supervisor checks and verify the user can identify the correct lab before leaving.

## CRUD coverage by administrative surface

This matrix describes controls and server actions found in source. A restricted operation can be intentional.

| Surface | Create | Read | Update | Delete |
| --- | --- | --- | --- | --- |
| [Platform settings](../src/app/platform/actions.ts) | System-managed | Overview and configuration | Tenancy mode, primary workspace, self-service | No standalone deletion |
| [Workspace management](../src/app/platform/tenants/actions.ts) | Super-admin provisioning or permitted self-service | Directory and workspace picker | Details, slug, admin assignment, suspension and reactivation | Super-admin only, typed slug and primary or last-active checks |
| [Global Users](../src/app/platform/users/actions.ts) | Provision account with optional membership | Search accounts and see memberships in active workspaces | Profile, access, credentials and platform privileges | Restricted by admin coverage and linked records |
| [Members](../src/app/t/[slug]/admin/users/actions.ts) | Invite and accept, or direct platform assignment | Search roster | Role, local details and access | Admin removal or self-leave in Account, preserving global identity |
| [Workspace invitations](../src/app/t/[slug]/admin/users/page.tsx) | Invite by email and role | Pending list includes expired entries for admins | Resend or refresh expiry, accept or decline | Admin cancellation deletes the pending record |

### Additional CRUD gaps

- **Update a pending invitation.** Correcting the address or role requires cancelling and recreating the invitation. Add a replacement flow that invalidates the old offer and shows the revised role before acceptance.
- **Read membership history.** Global Users omits suspended workspaces. Show them with a status label so support staff can distinguish suspension from removal.
- **Delete an account.** The [confirmation](../src/app/platform/users/user-forms.tsx) mentions fewer blockers than the [server checks](../src/app/platform/users/actions.ts). Preview all known blockers and offer Disable before asking for permanent deletion.
- **Delete a workspace.** The [confirmation](../src/app/platform/tenants/tenant-row-controls.tsx) names affected data types but gives no counts or recovery option. Show affected totals and offer suspension as the reversible choice.
