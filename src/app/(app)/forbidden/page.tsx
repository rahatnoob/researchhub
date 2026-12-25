import Link from "next/link";
import { Card } from "@/components/ui";

export const metadata = { title: "No access" };

// Where requireRole() sends people who aren't allowed on a page
export default function ForbiddenPage() {
  return (
    <Card className="mx-auto mt-12 max-w-md text-center">
      <p className="text-sm font-medium text-rose-600">403 · No access</p>
      <h1 className="mt-2 text-xl font-semibold text-slate-900">You don&apos;t have permission to view that page</h1>
      <p className="mt-2 text-sm text-slate-600">If you think you should, ask your lab admin to update your role.</p>
      <Link href="/dashboard" className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
        ← Back to dashboard
      </Link>
    </Card>
  );
}
