// Friendly "page not found" for any address that doesn't exist
// (and for notFound() calls without a closer not-found page).
import Link from "next/link";
import { Card } from "@/components/ui";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="max-w-md text-center">
        <p className="text-sm font-medium text-indigo-600">404 · Not found</p>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">We couldn&apos;t find that page</h1>
        <p className="mt-2 text-sm text-slate-600">The address may be mistyped, or the page was removed.</p>
        <Link href="/dashboard" className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
          ← Back to dashboard
        </Link>
      </Card>
    </main>
  );
}
