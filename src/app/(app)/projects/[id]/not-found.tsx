import Link from "next/link";
import { Card } from "@/components/ui";

// Shown when /projects/<id> doesn't match any project (notFound() was called)
export default function ProjectNotFound() {
  return (
    <Card className="mx-auto mt-12 max-w-md text-center">
      <p className="text-sm font-medium text-slate-500">404 · Not found</p>
      <h1 className="mt-2 text-xl font-semibold text-slate-900">That project doesn&apos;t exist</h1>
      <p className="mt-2 text-sm text-slate-600">It may have been deleted, or the link is wrong.</p>
      <Link href="/projects" className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
        ← All projects
      </Link>
    </Card>
  );
}
