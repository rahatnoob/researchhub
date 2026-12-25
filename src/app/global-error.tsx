// Last-resort error page, used only if the root layout itself fails.
// It replaces the whole document, so it brings its own <html> and <body>.
// Like error.tsx, it never shows internal error details.
"use client";

import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center px-4">
        <title>Something went wrong · ResearchHub</title>
        <div className="max-w-md rounded-lg border border-slate-200 bg-surface p-6 text-center shadow-xs">
          <h1 className="text-xl font-semibold text-slate-900">Sorry, something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">Please try again in a moment.</p>
          <button
            onClick={() => retry()}
            className="mt-6 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
