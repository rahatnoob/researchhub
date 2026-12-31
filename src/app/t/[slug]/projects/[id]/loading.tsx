// Shown instantly while the project page loads: a header and four board columns
import { Skeleton } from "@/components/ui";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading project">
      <span className="sr-only">Loading project</span>
      <Skeleton className="h-4 w-28" />
      <Skeleton className="mt-4 h-8 w-2/3" />
      <Skeleton className="mt-3 h-2 w-full max-w-md" />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-4 h-20 w-full" />
            <Skeleton className="mt-3 h-20 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
