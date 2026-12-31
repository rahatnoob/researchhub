import Link from "next/link";
import { Card } from "@/components/ui";
import { getTenantFromPath } from "@/lib/tenant";

// Shown when /t/[slug]/submissions/<id> doesn't match any submission in this tenant
export default async function SubmissionNotFound() {
  const tenant = await getTenantFromPath();
  return (
    <Card className="mx-auto mt-12 max-w-md text-center">
      <p className="text-sm font-medium text-slate-500">404 · Not found</p>
      <h1 className="mt-2 text-xl font-semibold text-slate-900">That submission doesn&apos;t exist</h1>
      <p className="mt-2 text-sm text-slate-600">It may have been deleted, or the link is wrong.</p>
      <Link
        href={tenant ? `/t/${tenant.slug}/submissions` : "/"}
        className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700"
      >
        {tenant ? "← All submissions" : "← Back to home"}
      </Link>
    </Card>
  );
}
