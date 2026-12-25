// =============================================================
// DASHBOARD — each role sees something different, with charts.
// Every chart is one grouped query; each role's queries run in parallel.
// =============================================================

import { SetupChecklist } from "@/components/setup-checklist";
import Link from "next/link";
import { and, asc, count, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { getPendingInvites } from "@/lib/groups";
import { SUBMISSION_STATUS_LABEL } from "@/lib/pipeline";
import { getSettings } from "@/lib/settings";
import { activityPerDay, completedPerWeek } from "@/lib/stats";
import { STATUS_LABEL } from "@/lib/task-rules";
import { ActivityFeed } from "@/components/activity-feed";
import { BarChart, DonutChart, LineChart, Sparkline } from "@/components/charts";
import { Card, DeadlineLabel, PageHeader, PROJECT_STATUS_LABEL, SubmissionStatusBadge } from "@/components/ui";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requireUser();
  // Admins are greeted by full name; everyone else by first name ("Dr." skipped)
  const greetName = user.role === "admin" ? user.name : user.name.replace(/^Dr\.\s*/, "").split(" ")[0];

  return (
    <>
      <PageHeader title={`Welcome, ${greetName}`} description={ROLE_INTRO[user.role]} />
      {user.role === "admin" && <AdminDashboard />}
      {user.role === "supervisor" && <SupervisorDashboard user={user} />}
      {user.role === "researcher" && <ResearcherDashboard user={user} />}
      <div className="mt-6">
        <UpcomingDeadlines />
      </div>
    </>
  );
}

const ROLE_INTRO = {
  admin: "You manage users and research groups across the department.",
  supervisor: "You lead research groups, review tasks and approve papers before submission.",
  researcher: "Here's what's on your plate across your groups and projects.",
};

// Shared: papers per stage, for a set of groups (null = all groups)
async function papersPerStage(groupIds: string[] | null) {
  const rows = await db
    .select({ status: s.submissions.status, n: count() })
    .from(s.submissions)
    .where(groupIds ? inArray(s.submissions.groupId, groupIds) : undefined)
    .groupBy(s.submissions.status);
  const by = new Map(rows.map((r) => [r.status, r.n]));
  return {
    labels: s.SUBMISSION_STATUSES.map((st) => SUBMISSION_STATUS_LABEL[st]),
    values: s.SUBMISSION_STATUSES.map((st) => by.get(st) ?? 0),
  };
}

// ---------------- ADMIN ----------------
async function AdminDashboard() {
  // All independent, so they run at the same time
  const [roleCounts, [groups], projectRows, papers, activity] = await Promise.all([
    db.select({ role: s.users.role, n: count() }).from(s.users).groupBy(s.users.role),
    db.select({ n: count() }).from(s.researchGroups),
    db.select({ status: s.projects.status, n: count() }).from(s.projects).groupBy(s.projects.status),
    papersPerStage(null),
    activityPerDay(30),
  ]);
  const byRole = Object.fromEntries(roleCounts.map((r) => [r.role, r.n]));
  const byProjectStatus = new Map(projectRows.map((r) => [r.status, r.n]));
  const projectTotal = projectRows.reduce((sum, r) => sum + r.n, 0);
  const paperTotal = papers.values.reduce((a, b) => a + b, 0);

  return (
    <>
      <div className="mb-6 max-w-2xl">
        <SetupChecklist compact />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Supervisors" value={byRole.supervisor ?? 0} />
        <Stat label="Researchers" value={byRole.researcher ?? 0} />
        <Stat label="Research groups" value={groups.n} />
        <Stat label="Projects" value={projectTotal} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <DonutChart
            title="Users by role"
            description={`${byRole.admin ?? 0} admins, ${byRole.supervisor ?? 0} supervisors and ${byRole.researcher ?? 0} researchers.`}
            slices={[
              { label: "Admins", value: byRole.admin ?? 0 },
              { label: "Supervisors", value: byRole.supervisor ?? 0 },
              { label: "Researchers", value: byRole.researcher ?? 0 },
            ]}
            centerLabel="users"
          />
          <Link href="/admin/users" className="mt-3 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
            Manage users and roles →
          </Link>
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
        <ActivityFeed title="Recent activity across the department" />
      </div>
    </>
  );
}

// ---------------- SUPERVISOR ----------------
async function SupervisorDashboard({ user }: { user: CurrentUser }) {
  const myGroups = await db
    .select({ id: s.researchGroups.id, name: s.researchGroups.name })
    .from(s.researchGroups)
    .where(eq(s.researchGroups.supervisorId, user.id))
    .orderBy(asc(s.researchGroups.name));
  const groupIds = myGroups.map((g) => g.id);

  const [inReview, awaitingApproval, taskCounts, myProjects, papers, completed] = await Promise.all([
    // Tasks waiting for my review, in projects of groups I supervise
    db
      .select({ id: s.tasks.id, title: s.tasks.title, project: s.projects.title, assignee: s.users.name })
      .from(s.tasks)
      .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
      .leftJoin(s.users, eq(s.tasks.assigneeId, s.users.id))
      .where(and(inArray(s.projects.groupId, groupIds), eq(s.tasks.status, "in_review"))),
    // Papers waiting for my approval
    db
      .select({ id: s.submissions.id, title: s.submissions.title })
      .from(s.submissions)
      .where(and(inArray(s.submissions.groupId, groupIds), eq(s.submissions.status, "internal_review"))),
    // Tasks per project and status, in ONE grouped query (for the stacked bars)
    db
      .select({ projectId: s.tasks.projectId, status: s.tasks.status, n: count() })
      .from(s.tasks)
      .innerJoin(s.projects, eq(s.tasks.projectId, s.projects.id))
      .where(inArray(s.projects.groupId, groupIds))
      .groupBy(s.tasks.projectId, s.tasks.status),
    db
      .select({ id: s.projects.id, title: s.projects.title, groupId: s.projects.groupId })
      .from(s.projects)
      .where(inArray(s.projects.groupId, groupIds))
      .orderBy(asc(s.projects.title)),
    papersPerStage(groupIds),
    completedPerWeek({ groupIds }),
  ]);
  const countOf = new Map(taskCounts.map((r) => [`${r.projectId}:${r.status}`, r.n]));

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Groups you lead" value={myGroups.length} />
        <Stat label="Tasks to review" value={inReview.length} highlight={inReview.length > 0} />
        <Stat label="Papers to approve" value={awaitingApproval.length} highlight={awaitingApproval.length > 0} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ListCard title="Tasks waiting for your review" empty="Nothing to review right now.">
          {inReview.map((t) => (
            <li key={t.id} className="py-3">
              <Link href={`/tasks/${t.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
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
              <Link href={`/submissions/${p.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                {p.title}
              </Link>
            </li>
          ))}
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

// ---------------- RESEARCHER ----------------
async function ResearcherDashboard({ user }: { user: CurrentUser }) {
  const [memberships, myTasks, invites, mySubmissions, statusCounts, completed] = await Promise.all([
    db.query.groupMembers.findMany({
      where: eq(s.groupMembers.userId, user.id),
      with: { group: { columns: { name: true } } },
    }),
    db.query.tasks.findMany({
      where: and(eq(s.tasks.assigneeId, user.id), ne(s.tasks.status, "done")),
      with: { project: { columns: { title: true } } },
      orderBy: [asc(s.tasks.dueDate)],
    }),
    getPendingInvites(user.email),
    // Papers this researcher is an author on
    db
      .select({ id: s.submissions.id, title: s.submissions.title, status: s.submissions.status })
      .from(s.submissionAuthors)
      .innerJoin(s.submissions, eq(s.submissionAuthors.submissionId, s.submissions.id))
      .where(eq(s.submissionAuthors.userId, user.id))
      .orderBy(desc(s.submissions.updatedAt)),
    db
      .select({ status: s.tasks.status, n: count() })
      .from(s.tasks)
      .where(eq(s.tasks.assigneeId, user.id))
      .groupBy(s.tasks.status),
    completedPerWeek({ assigneeId: user.id }),
  ]);
  const byStatus = new Map(statusCounts.map((r) => [r.status, r.n]));
  const completedTotal = completed.values.reduce((a, b) => a + b, 0);
  const now = new Date();
  const overdue = myTasks.filter((t) => t.dueDate && t.dueDate < now).length;

  return (
    <>
      {/* Small heads-up when a supervisor has invited this researcher */}
      {invites.length > 0 && (
        <Link
          href="/groups"
          className="mb-6 block rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
        >
          You have {invites.length} pending group invitation{invites.length === 1 ? "" : "s"}. View and answer them →
        </Link>
      )}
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
                    <Link href={`/tasks/${t.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {t.title}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {t.project.title} · {STATUS_LABEL[t.status]}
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
              {m.group.name}
            </li>
          ))}
        </ListCard>
      </div>
      <div className="mt-6">
        <ListCard title="Your submissions" empty="You're not an author on any paper yet.">
          {mySubmissions.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <Link href={`/submissions/${p.id}`} className="min-w-0 text-sm font-medium text-slate-900 hover:text-indigo-700">
                {p.title}
              </Link>
              <SubmissionStatusBadge status={p.status} />
            </li>
          ))}
        </ListCard>
      </div>
    </>
  );
}


// ---------------- EVERYONE: venue deadlines within the warning window ----------------
// (Settings → "Deadline warning", 30 days unless the admin changed it)
async function UpcomingDeadlines() {
  const { deadlineWarningDays: days } = await getSettings();
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const soon = await db
    .select({ id: s.venues.id, name: s.venues.name, deadline: s.venues.deadline })
    .from(s.venues)
    .where(and(gte(s.venues.deadline, now), lte(s.venues.deadline, until)))
    .orderBy(asc(s.venues.deadline));
  return (
    <ListCard title="Upcoming deadlines" empty={`No venue deadlines in the next ${days} days.`}>
      {soon.map((v) => (
        <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Link href="/venues" className="min-w-0 text-sm font-medium text-slate-900 hover:text-indigo-700">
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

// ---------------- small building blocks ----------------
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
