import Link from "next/link";
import { and, asc, count, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { getTenantPendingGroupInvites } from "@/lib/groups";
import { SUBMISSION_STATUS_LABEL } from "@/lib/pipeline";
import { evaluateDualBlindStage } from "@/lib/prisma";
import { tenantActivityPerDay, tenantCompletedPerWeek } from "@/lib/stats";
import { STATUS_LABEL } from "@/lib/task-rules";
import { requireTenantAccess, type TenantContext } from "@/lib/tenant";
import { ActivityFeed } from "@/components/activity-feed";
import { BarChart, DonutChart, LineChart, Sparkline } from "@/components/charts";
import { Card, DeadlineLabel, PageHeader, PROJECT_STATUS_LABEL, ReviewPhaseBadge, SubmissionStatusBadge } from "@/components/ui";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ params, searchParams }: PageProps<"/t/[slug]/dashboard">) {
  const { slug } = await params;
  const ctx = await requireTenantAccess(slug);
  const verified = (await searchParams).verified === "1";
  const invites = await getTenantPendingGroupInvites(ctx.tenant.id, ctx.user.email);
  const greetName = ctx.membership.role === "admin" ? ctx.user.name : ctx.user.name.replace(/^Dr\.\s*/, "").split(" ")[0];

  return (
    <>
      {verified && (
        <div role="status" className="mb-6 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200 ring-inset">
          Your email address is verified.
        </div>
      )}
      {invites.length > 0 && (
        <Link
          href={`${ctx.basePath}/groups`}
          className="mb-6 block rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
        >
          You have {invites.length} pending group invitation{invites.length === 1 ? "" : "s"}. View and answer them →
        </Link>
      )}
      <PageHeader title={`Welcome, ${greetName}`} description={ROLE_INTRO[ctx.membership.role]} />
      {ctx.membership.role === "admin" && <AdminDashboard ctx={ctx} />}
      {ctx.membership.role === "supervisor" && <SupervisorDashboard ctx={ctx} />}
      {ctx.membership.role === "researcher" && <ResearcherDashboard ctx={ctx} />}
      <div className="mt-6">
        <UpcomingDeadlines ctx={ctx} />
      </div>
    </>
  );
}

const ROLE_INTRO = {
  admin: "You manage members, groups, and settings for this workspace.",
  supervisor: "You lead research groups, review tasks and approve papers before submission.",
  researcher: "Here's what's on your plate across your groups and projects.",
};

async function papersPerStage(tenantId: string, groupIds: string[] | null) {
  if (groupIds && groupIds.length === 0) {
    return {
      labels: s.SUBMISSION_STATUSES.map((st) => SUBMISSION_STATUS_LABEL[st]),
      values: s.SUBMISSION_STATUSES.map(() => 0),
    };
  }
  const rows = await db
    .select({ status: s.submissions.status, n: count() })
    .from(s.submissions)
    .where(and(eq(s.submissions.tenantId, tenantId), groupIds ? inArray(s.submissions.groupId, groupIds) : undefined))
    .groupBy(s.submissions.status);
  const by = new Map(rows.map((r) => [r.status, r.n]));
  return {
    labels: s.SUBMISSION_STATUSES.map((st) => SUBMISSION_STATUS_LABEL[st]),
    values: s.SUBMISSION_STATUSES.map((st) => by.get(st) ?? 0),
  };
}

async function AdminDashboard({ ctx }: { ctx: TenantContext }) {
  const tenantId = ctx.tenant.id;
  const [roleCounts, [groups], projectRows, papers, activity] = await Promise.all([
    db
      .select({ role: s.tenantMemberships.role, n: count() })
      .from(s.tenantMemberships)
      .where(and(eq(s.tenantMemberships.tenantId, tenantId), eq(s.tenantMemberships.disabled, false)))
      .groupBy(s.tenantMemberships.role),
    db.select({ n: count() }).from(s.researchGroups).where(eq(s.researchGroups.tenantId, tenantId)),
    db
      .select({ status: s.projects.status, n: count() })
      .from(s.projects)
      .where(eq(s.projects.tenantId, tenantId))
      .groupBy(s.projects.status),
    papersPerStage(tenantId, null),
    tenantActivityPerDay(tenantId, 30),
  ]);
  const byRole = Object.fromEntries(roleCounts.map((r) => [r.role, r.n]));
  const byProjectStatus = new Map(projectRows.map((r) => [r.status, r.n]));
  const projectTotal = projectRows.reduce((sum, r) => sum + r.n, 0);
  const paperTotal = papers.values.reduce((a, b) => a + b, 0);

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Supervisors" value={byRole.supervisor ?? 0} />
        <Stat label="Researchers" value={byRole.researcher ?? 0} />
        <Stat label="Research groups" value={groups.n} />
        <Stat label="Projects" value={projectTotal} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <DonutChart
            title="Members by role"
            description={`${byRole.admin ?? 0} admins, ${byRole.supervisor ?? 0} supervisors and ${byRole.researcher ?? 0} researchers.`}
            slices={[
              { label: "Admins", value: byRole.admin ?? 0 },
              { label: "Supervisors", value: byRole.supervisor ?? 0 },
              { label: "Researchers", value: byRole.researcher ?? 0 },
            ]}
            centerLabel="members"
          />
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-medium">
            <Link href={`${ctx.basePath}/admin/users`} className="text-indigo-600 hover:text-indigo-700">
              Manage members →
            </Link>
            <Link href={`${ctx.basePath}/admin/roles`} className="text-indigo-600 hover:text-indigo-700">
              Custom roles →
            </Link>
          </div>
        </Card>
        <Card>
          <BarChart
            title="Papers per stage"
            description={`${paperTotal} papers across all groups, counted by their stage in the pipeline.`}
            labels={papers.labels}
            series={[{ name: "Papers", values: papers.values }]}
          />
        </Card>
        <Card>
          <LineChart
            title="Activity per day (last 30 days)"
            description={`${activity.values.reduce((a, b) => a + b, 0)} actions logged in the last 30 days.`}
            labels={activity.labels}
            series={[{ name: "Actions", values: activity.values }]}
          />
        </Card>
        <Card>
          <BarChart
            title="Projects by status"
            description={`${projectTotal} projects, counted by status.`}
            labels={s.PROJECT_STATUSES.map((st) => PROJECT_STATUS_LABEL[st])}
            series={[{ name: "Projects", values: s.PROJECT_STATUSES.map((st) => byProjectStatus.get(st) ?? 0) }]}
          />
        </Card>
      </div>
      <div className="mt-6">
        <ActivityFeed tenantId={tenantId} title="Recent activity across this workspace" />
      </div>
    </>
  );
}

async function SupervisorDashboard({ ctx }: { ctx: TenantContext }) {
  const tenantId = ctx.tenant.id;
  const myGroups = await db
    .select({ id: s.researchGroups.id, name: s.researchGroups.name })
    .from(s.researchGroups)
    .where(and(eq(s.researchGroups.tenantId, tenantId), eq(s.researchGroups.supervisorId, ctx.user.id)))
    .orderBy(asc(s.researchGroups.name));
  const groupIds = myGroups.map((g) => g.id);

  const [inReview, awaitingApproval, taskCounts, myProjects, papers, completed, groupReviews, pendingDualStudies, dualVotes] = await Promise.all([
    groupIds.length
      ? db
          .select({ id: s.tasks.id, title: s.tasks.title, project: s.projects.title, assignee: s.users.name })
          .from(s.tasks)
          .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
          .leftJoin(s.users, eq(s.tasks.assigneeId, s.users.id))
          .where(and(eq(s.projects.tenantId, tenantId), inArray(s.projects.groupId, groupIds), eq(s.tasks.status, "in_review")))
      : [],
    groupIds.length
      ? db
          .select({ id: s.submissions.id, title: s.submissions.title })
          .from(s.submissions)
          .where(and(eq(s.submissions.tenantId, tenantId), inArray(s.submissions.groupId, groupIds), eq(s.submissions.status, "internal_review")))
      : [],
    groupIds.length
      ? db
          .select({ projectId: s.tasks.projectId, status: s.tasks.status, n: count() })
          .from(s.tasks)
          .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
          .where(and(eq(s.projects.tenantId, tenantId), inArray(s.projects.groupId, groupIds)))
          .groupBy(s.tasks.projectId, s.tasks.status)
      : [],
    groupIds.length
      ? db
          .select({ id: s.projects.id, title: s.projects.title, groupId: s.projects.groupId })
          .from(s.projects)
          .where(and(eq(s.projects.tenantId, tenantId), inArray(s.projects.groupId, groupIds)))
          .orderBy(asc(s.projects.title))
      : [],
    papersPerStage(tenantId, groupIds),
    tenantCompletedPerWeek(tenantId, { groupIds }),
    groupIds.length
      ? db
          .select({
            id: s.literatureReviews.id,
            title: s.literatureReviews.title,
            phase: s.literatureReviews.phase,
            screeningMode: s.literatureReviews.screeningMode,
            topicApprovedAt: s.literatureReviews.topicApprovedAt,
          })
          .from(s.literatureReviews)
          .where(and(eq(s.literatureReviews.tenantId, tenantId), inArray(s.literatureReviews.groupId, groupIds)))
          .orderBy(desc(s.literatureReviews.updatedAt))
      : [],
    groupIds.length
      ? db
          .select({
            id: s.reviewStudies.id,
            reviewId: s.reviewStudies.reviewId,
            screeningStage: s.reviewStudies.screeningStage,
          })
          .from(s.reviewStudies)
          .innerJoin(s.literatureReviews, eq(s.reviewStudies.reviewId, s.literatureReviews.id))
          .where(
            and(
              eq(s.reviewStudies.tenantId, tenantId),
              inArray(s.literatureReviews.groupId, groupIds),
              eq(s.literatureReviews.screeningMode, "dual_blind"),
              eq(s.reviewStudies.pool, "formal"),
              eq(s.reviewStudies.finalDecision, "pending"),
            ),
          )
      : [],
    groupIds.length
      ? db
          .select({
            studyId: s.reviewScreeningVotes.studyId,
            stage: s.reviewScreeningVotes.stage,
            reviewerId: s.reviewScreeningVotes.reviewerId,
            vote: s.reviewScreeningVotes.vote,
          })
          .from(s.reviewScreeningVotes)
          .innerJoin(s.literatureReviews, eq(s.reviewScreeningVotes.reviewId, s.literatureReviews.id))
          .where(and(eq(s.reviewScreeningVotes.tenantId, tenantId), inArray(s.literatureReviews.groupId, groupIds)))
      : [],
  ]);
  const conflictsByReview = new Map<string, number>();
  for (const st of pendingDualStudies) {
    const sv = dualVotes.filter((v) => v.studyId === st.id && v.stage === st.screeningStage);
    if (sv.length >= 2 && evaluateDualBlindStage(sv).status === "conflict") {
      conflictsByReview.set(st.reviewId, (conflictsByReview.get(st.reviewId) ?? 0) + 1);
    }
  }
  const slrAttentionCount = groupReviews.filter(
    (r) => !r.topicApprovedAt || (conflictsByReview.get(r.id) ?? 0) > 0,
  ).length;
  const countOf = new Map(taskCounts.map((r) => [`${r.projectId}:${r.status}`, r.n]));

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Groups you lead" value={myGroups.length} />
        <Stat label="Tasks to review" value={inReview.length} highlight={inReview.length > 0} />
        <Stat label="Papers to approve" value={awaitingApproval.length} highlight={awaitingApproval.length > 0} />
        <Stat label="SLR reviews" value={groupReviews.length} highlight={slrAttentionCount > 0} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ListCard title="Tasks waiting for your review" empty="Nothing to review right now.">
          {inReview.map((t) => (
            <li key={t.id} className="py-3">
              <Link href={`${ctx.basePath}/tasks/${t.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                {t.title}
              </Link>
              <div className="text-xs text-slate-500">
                {t.project} · {t.assignee ?? "Unassigned"}
              </div>
            </li>
          ))}
        </ListCard>
        <ListCard title="Papers waiting for your approval" empty="No papers waiting.">
          {awaitingApproval.map((p) => (
            <li key={p.id} className="py-3">
              <Link href={`${ctx.basePath}/submissions/${p.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                {p.title}
              </Link>
            </li>
          ))}
        </ListCard>
      </div>
      <div className="mt-6">
        <ListCard title="Systematic reviews needing attention" empty="All reviews are on track.">
          {groupReviews.map((r) => {
            const conflicts = conflictsByReview.get(r.id) ?? 0;
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`${ctx.basePath}/reviews/${r.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                    {r.title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <ReviewPhaseBadge phase={r.phase} />
                    {!r.topicApprovedAt && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                        Topic awaiting approval
                      </span>
                    )}
                    {conflicts > 0 && (
                      <Link
                        href={`${ctx.basePath}/reviews/${r.id}/screening?view=conflicts`}
                        className="rounded-full bg-rose-100 px-2 py-0.5 font-medium text-rose-700 hover:underline"
                      >
                        {conflicts} screening conflict{conflicts === 1 ? "" : "s"}
                      </Link>
                    )}
                  </div>
                </div>
                <Link href={`${ctx.basePath}/reviews/${r.id}`} className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
                  Open →
                </Link>
              </li>
            );
          })}
        </ListCard>
      </div>

      {myGroups.length > 0 && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          {myGroups.map((g) => {
            const projects = myProjects.filter((p) => p.groupId === g.id);
            return (
              <Card key={g.id}>
                {projects.length === 0 ? (
                  <>
                    <h2 className="text-sm font-semibold text-slate-900">Tasks by status · {g.name}</h2>
                    <p className="mt-2 text-sm text-slate-500">No projects in this group yet.</p>
                  </>
                ) : (
                  <BarChart
                    title={`Tasks by status · ${g.name}`}
                    description={`Tasks in each of ${g.name}'s ${projects.length} projects, split by status.`}
                    labels={projects.map((p) => p.title)}
                    series={s.TASK_STATUSES.map((st) => ({
                      name: STATUS_LABEL[st],
                      values: projects.map((p) => countOf.get(`${p.id}:${st}`) ?? 0),
                    }))}
                  />
                )}
              </Card>
            );
          })}
          <Card>
            <BarChart
              title="Papers per stage (your groups)"
              description={`${papers.values.reduce((a, b) => a + b, 0)} papers in the groups you lead, by stage.`}
              labels={papers.labels}
              series={[{ name: "Papers", values: papers.values }]}
            />
          </Card>
          <Card>
            <LineChart
              title="Tasks completed per week (last 8 weeks)"
              description={`${completed.values.reduce((a, b) => a + b, 0)} tasks in your groups were moved to Done in the last 8 weeks.`}
              labels={completed.labels.map((l) => `Wk of ${l}`)}
              series={[{ name: "Completed", values: completed.values }]}
            />
          </Card>
        </div>
      )}
    </>
  );
}

async function ResearcherDashboard({ ctx }: { ctx: TenantContext }) {
  const tenantId = ctx.tenant.id;
  const [memberships, myTasks, mySubmissions, statusCounts, completed] = await Promise.all([
    db
      .select({ groupId: s.groupMembers.groupId, groupName: s.researchGroups.name })
      .from(s.groupMembers)
      .innerJoin(s.researchGroups, eq(s.groupMembers.groupId, s.researchGroups.id))
      .where(and(eq(s.groupMembers.userId, ctx.user.id), eq(s.researchGroups.tenantId, tenantId))),
    db
      .select({
        id: s.tasks.id,
        title: s.tasks.title,
        status: s.tasks.status,
        dueDate: s.tasks.dueDate,
        projectTitle: s.projects.title,
      })
      .from(s.tasks)
      .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
      .where(and(eq(s.projects.tenantId, tenantId), eq(s.tasks.assigneeId, ctx.user.id), ne(s.tasks.status, "done")))
      .orderBy(asc(s.tasks.dueDate)),
    db
      .select({ id: s.submissions.id, title: s.submissions.title, status: s.submissions.status })
      .from(s.submissionAuthors)
      .innerJoin(s.submissions, eq(s.submissionAuthors.submissionId, s.submissions.id))
      .where(and(eq(s.submissionAuthors.userId, ctx.user.id), eq(s.submissions.tenantId, tenantId)))
      .orderBy(desc(s.submissions.updatedAt)),
    db
      .select({ status: s.tasks.status, n: count() })
      .from(s.tasks)
      .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
      .where(and(eq(s.projects.tenantId, tenantId), eq(s.tasks.assigneeId, ctx.user.id)))
      .groupBy(s.tasks.status),
    tenantCompletedPerWeek(tenantId, { assigneeId: ctx.user.id }),
  ]);
  const byStatus = new Map(statusCounts.map((r) => [r.status, r.n]));
  const completedTotal = completed.values.reduce((a, b) => a + b, 0);
  const now = new Date();
  const overdue = myTasks.filter((t) => t.dueDate && t.dueDate < now).length;

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Your groups" value={memberships.length} />
        <Stat label="Open tasks" value={myTasks.length} />
        <Stat label="Overdue" value={overdue} highlight={overdue > 0} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <DonutChart
            title="My tasks by status"
            description={`Your ${statusCounts.reduce((a, r) => a + r.n, 0)} tasks: ${s.TASK_STATUSES.map((st) => `${byStatus.get(st) ?? 0} ${STATUS_LABEL[st].toLowerCase()}`).join(", ")}.`}
            slices={s.TASK_STATUSES.map((st) => ({ label: STATUS_LABEL[st], value: byStatus.get(st) ?? 0 }))}
            centerLabel="tasks"
          />
        </Card>
        <Card>
          <Sparkline
            title="Tasks I completed per week"
            description={`You completed ${completedTotal} tasks in the last 8 weeks.`}
            labels={completed.labels.map((l) => `Week of ${l}`)}
            values={completed.values}
            summary={`${completedTotal} in the last 8 weeks`}
          />
        </Card>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ListCard title="Your open tasks" empty="No open tasks. Nice work!">
            {myTasks.map((t) => {
              const late = t.dueDate && t.dueDate < now;
              return (
                <li key={t.id} className="flex items-start justify-between gap-4 py-3">
                  <div>
                    <Link href={`${ctx.basePath}/tasks/${t.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {t.title}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {t.projectTitle} · {STATUS_LABEL[t.status]}
                    </div>
                  </div>
                  {t.dueDate && (
                    <span className={late ? "shrink-0 text-xs font-medium text-rose-600" : "shrink-0 text-xs text-slate-500"}>
                      {late ? "Overdue · " : "Due "}
                      {t.dueDate.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                  )}
                </li>
              );
            })}
          </ListCard>
        </div>
        <ListCard title="Your groups" empty="You haven't joined a group yet.">
          {memberships.map((m) => (
            <li key={m.groupId} className="py-3 text-sm font-medium text-slate-900">
              <Link href={`${ctx.basePath}/groups/${m.groupId}`} className="hover:text-indigo-700">
                {m.groupName}
              </Link>
            </li>
          ))}
        </ListCard>
      </div>
      <div className="mt-6">
        <ListCard title="Your submissions" empty="You're not an author on any paper yet.">
          {mySubmissions.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <Link href={`${ctx.basePath}/submissions/${p.id}`} className="min-w-0 text-sm font-medium text-slate-900 hover:text-indigo-700">
                {p.title}
              </Link>
              <SubmissionStatusBadge status={p.status} />
            </li>
          ))}
        </ListCard>
      </div>
      <div className="mt-6">
        <ResearcherReviewsCard ctx={ctx} groupIds={memberships.map((m) => m.groupId)} />
      </div>
    </>
  );
}

async function ResearcherReviewsCard({ ctx, groupIds }: { ctx: TenantContext; groupIds: string[] }) {
  const rows = groupIds.length
    ? await db
        .select({
          id: s.literatureReviews.id,
          title: s.literatureReviews.title,
          phase: s.literatureReviews.phase,
        })
        .from(s.literatureReviews)
        .where(and(eq(s.literatureReviews.tenantId, ctx.tenant.id), inArray(s.literatureReviews.groupId, groupIds)))
        .orderBy(desc(s.literatureReviews.updatedAt))
        .limit(5)
    : [];
  return (
    <ListCard title="Your systematic reviews" empty="No systematic reviews in your groups yet.">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Link href={`${ctx.basePath}/reviews/${r.id}`} className="min-w-0 text-sm font-medium text-slate-900 hover:text-indigo-700">
            {r.title}
          </Link>
          <ReviewPhaseBadge phase={r.phase} />
        </li>
      ))}
    </ListCard>
  );
}

async function UpcomingDeadlines({ ctx }: { ctx: TenantContext }) {
  const days = ctx.tenant.deadlineWarningDays;
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const soon = await db
    .select({ id: s.venues.id, name: s.venues.name, deadline: s.venues.deadline })
    .from(s.venues)
    .where(and(eq(s.venues.tenantId, ctx.tenant.id), gte(s.venues.deadline, now), lte(s.venues.deadline, until)))
    .orderBy(asc(s.venues.deadline));
  return (
    <ListCard title="Upcoming deadlines" empty={`No venue deadlines in the next ${days} days.`}>
      {soon.map((v) => (
        <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Link href={`${ctx.basePath}/venues/${v.id}`} className="min-w-0 text-sm font-medium text-slate-900 hover:text-indigo-700">
            {v.name}
          </Link>
          <span className="text-sm">
            <DeadlineLabel deadline={v.deadline} warnDays={days} />
          </span>
        </li>
      ))}
    </ListCard>
  );
}

function Stat({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <Card>
      <div className={highlight ? "text-3xl font-semibold text-amber-600" : "text-3xl font-semibold text-slate-900"}>
        {value}
      </div>
      <div className="mt-1 text-sm text-slate-500">{label}</div>
    </Card>
  );
}

function ListCard({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <Card>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {children.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="mt-1 divide-y divide-slate-100">{children}</ul>
      )}
    </Card>
  );
}
