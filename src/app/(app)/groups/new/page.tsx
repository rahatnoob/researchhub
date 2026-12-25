// =============================================================
// NEW GROUP (admins only)
// =============================================================

import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { NewGroupForm } from "./new-group-form";

export const metadata = { title: "New group" };

export default async function NewGroupPage() {
  await requireRole("admin"); // everyone else goes to /forbidden

  const supervisors = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.role, "supervisor"))
    .orderBy(asc(users.name));

  return (
    <>
      <PageHeader
        title="New research group"
        description="The supervisor you choose becomes the group's lead."
        actions={
          <Link href="/groups" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            ← All groups
          </Link>
        }
      />
      <Card className="max-w-xl">
        <NewGroupForm supervisors={supervisors} />
      </Card>
    </>
  );
}
