// =============================================================
// Friendly page for unexpected errors anywhere in the app.
// It never shows the error's message or stack trace: those can
// contain internal details. Only a short reference code (the
// "digest") is shown, which matches the server's logs.
// =============================================================
"use client"; // error pages must be client components

import Link from "next/link";
import { Button, Card } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="max-w-md text-center">
        <title>Something went wrong · ResearchHub</title>
        <p className="text-sm font-medium text-rose-600">Something went wrong</p>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Sorry, that didn&apos;t work</h1>
        <p className="mt-2 text-sm text-slate-600">
          Please try again. If it keeps happening, tell your lab admin what you were doing
          {digest ? " and give them this code" : ""}.
        </p>
        {digest && <p className="mt-2 font-mono text-xs text-slate-500">Error code: {digest}</p>}
        <div className="mt-6 flex justify-center gap-3">
          <Button onClick={() => retry()}>Try again</Button>
          <Link href="/dashboard" className="inline-flex items-center rounded-md px-4 py-2 text-sm font-medium text-indigo-600 hover:bg-indigo-50">
            Go to dashboard
          </Link>
        </div>
      </Card>
    </main>
  );
}
