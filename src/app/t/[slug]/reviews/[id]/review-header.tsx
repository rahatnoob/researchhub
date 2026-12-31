import { ReviewNavigation, type NavLinkItem } from "./workspace";
import Link from "next/link";
import { type LiteratureReview } from "@/db/schema";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { REVIEW_PHASE_META, resolveReviewFeatures } from "@/lib/review-templates";
import { LiveRefresh } from "@/components/live";
import { formatDate } from "@/components/ui";

type Props = {
  basePath: string;
  review: LiteratureReview;
  group: { id: string; name: string };
  linkedProject: { id: string; title: string } | null;
  linkedSubmission?: { id: string; title: string } | null;
  approverName: string | null;
  lockerName: string | null;
  activeTab:
    | "topic"
    | "explore"
    | "protocol"
    | "searches"
    | "screening"
    | "studies"
    | "landscape"
    | "synthesis"
    | "reporting"
    | "manuscript"
    | "manage";
};

export async function ReviewHeader({
  basePath,
  review,
  group,
  linkedProject,
  linkedSubmission,
  approverName,
  lockerName,
  activeTab,
}: Props) {
  const currentPhase = REVIEW_PHASE_META[review.phase];
  const features = resolveReviewFeatures(review.enabledFeatures);
  const pipeline = await loadReviewPipelineProgress(review.tenantId, review.id);
  const s = pipeline?.summary.stepMap;
  const optMap = new Map((pipeline?.summary.optionalModules ?? []).map((m) => [m.key, m]));

  const plan: NavLinkItem[] = [
    { path: "/explore", name: "Explore", status: "optional", badge: optMap.get("explore")?.badge ?? "Optional" },
  ];
  if (features.topicCoaching) {
    plan.push({
      path: "/#topic",
      name: "Topic & Checklists",
      status: "optional",
      badge: optMap.get("topic")?.badge ?? "Optional",
    });
  }
  if (features.landscapeGaps) {
    plan.push({
      path: "/landscape",
      name: "Landscape & Gaps",
      status: "optional",
      badge: optMap.get("landscape")?.badge ?? "Optional",
    });
  }
  plan.push({
    path: "/protocol",
    name: "Protocol",
    status: s?.protocol.status,
    badge: s?.protocol.badge,
  });

  const searchSelect: NavLinkItem[] = [
    { path: "/searches", name: "Searches", status: s?.searches.status, badge: s?.searches.badge },
    { path: "/screening", name: "Screening", status: s?.screening.status, badge: s?.screening.badge },
  ];

  const analyze: NavLinkItem[] = [
    { path: "/studies", name: "Extraction", status: s?.extraction.status, badge: s?.extraction.badge },
    {
      path: "/synthesis",
      name: features.qualityAppraisal ? "Quality & Synthesis" : "Synthesis",
      status: s?.synthesis.status,
      badge: s?.synthesis.badge,
    },
  ];

  const report: NavLinkItem[] = [];
  if (features.manuscriptWorkspace) {
    report.push({
      path: "/manuscript",
      name: "Manuscript & Venues",
      status: "optional",
      badge: optMap.get("manuscript")?.badge ?? "Optional",
    });
  }
  report.push({
    path: "/reporting",
    name: "Reporting & PRISMA",
    status: s?.reporting.status,
    badge: s?.reporting.badge,
  });

  const groups: [string, NavLinkItem[]][] = [
    ["01  Plan", plan],
    ["02  Search & Select", searchSelect],
    ["03  Analyze", analyze],
    ["04  Report", report],
  ];
  if (features.recordManager) {
    groups.push(["Tools", [{ path: "/manage", name: "Manage records" }]]);
  }

  const computedStageLabel = pipeline?.summary.computedStage.label;

  return (
    <div className={activeTab === "screening" ? "mb-3" : "mb-6"}>
      <LiveRefresh scopes={[`review:${review.id}`]} />
      <ReviewNavigation
        groups={groups}
        active={activeTab === "topic" ? "" : "/" + activeTab}
        note={currentPhase.stepNote}
      />
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              className={
                activeTab === "screening"
                  ? "max-w-full truncate text-lg font-semibold md:max-w-[65%]"
                  : "text-2xl font-semibold text-slate-900"
              }
              title={review.title}
            >
              {review.title}
            </h1>
            {computedStageLabel && (
              <span
                className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"
                title="Computed from live review activity"
              >
                Stage · {computedStageLabel}
              </span>
            )}
            <span
              className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700"
              title="Manager-controlled workflow phase"
            >
              Phase · {currentPhase.label}
            </span>
            {review.archivedAt && <span className="text-xs font-semibold text-amber-700">Archived</span>}
            {review.researchArea && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {review.researchArea}
              </span>
            )}
          </div>
          {activeTab !== "screening" && (
            <>
              <p className="mt-1 max-w-3xl text-sm text-slate-600">{review.topic}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <span>
                  Group:{" "}
                  <Link
                    href={`${basePath}/groups/${group.id}`}
                    className="font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    {group.name}
                  </Link>
                </span>
                {linkedProject && (
                  <span>
                    Linked project:{" "}
                    <Link
                      href={`${basePath}/projects/${linkedProject.id}`}
                      className="font-medium text-indigo-600 hover:text-indigo-700"
                    >
                      {linkedProject.title}
                    </Link>
                  </span>
                )}
                {linkedSubmission && (
                  <span>
                    Linked submission:{" "}
                    <Link
                      href={`${basePath}/submissions/${linkedSubmission.id}`}
                      className="font-medium text-emerald-700 hover:text-emerald-800"
                    >
                      {linkedSubmission.title}
                    </Link>
                  </span>
                )}
                {review.topicApprovedAt && (
                  <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                    ✓ Topic approved{approverName ? ` by ${approverName}` : ""} on {formatDate(review.topicApprovedAt)}
                  </span>
                )}
                {review.protocolLockedAt && (
                  <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                    🔒 Protocol locked{lockerName ? ` by ${lockerName}` : ""} on {formatDate(review.protocolLockedAt)}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
