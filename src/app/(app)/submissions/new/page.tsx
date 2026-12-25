// =============================================================
// NEW SUBMISSION — any member of a research group can start a paper
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { loadGroupChoices, loadVenueChoices } from "../load-choices";
import { getSettings } from "@/lib/settings";
import { SubmissionForm } from "../submission-form";

export const metadata = { title: "New submission" };

export default async function NewSubmissionPage() {
  const user = await requireUser();
  const memberships = await db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, user.id));
  if (memberships.length === 0) redirect("/forbidden"); // not in any group yet

  const [groups, venues] = await Promise.all([loadGroupChoices(memberships.map((m) => m.groupId)), loadVenueChoices()]);

  return (
    <>
      <PageHeader
        title="New submission"
        description="Start tracking a paper. You can upload the manuscript on the next page."
        actions={
          <Link href="/submissions" className={textLinkClass}>
            ← All submissions
          </Link>
        }
      />
      <Card className="max-w-2xl">
        <SubmissionForm groups={groups} venues={venues} areas={(await getSettings()).researchAreas} currentUserId={user.id} />
      </Card>
    </>
  );
}
