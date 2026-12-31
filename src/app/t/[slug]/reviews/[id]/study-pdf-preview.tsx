"use client";

import { useEffect, useState } from "react";
import { cn } from "@/components/ui";

export function StudyPdfPreview({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  pdfFileName,
  heightClass = "h-[640px]",
  className,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  pdfFileName: string;
  heightClass?: string;
  className?: string;
}) {
  const [loaded, setLoaded] = useState<{
    url: string;
    blobUrl: string | null;
    error: string | null;
  } | null>(null);

  const apiUrl = `/api/t/${tenantSlug}/reviews/${reviewId}/studies/${studyId}/pdf`;
  const isCurrent = loaded?.url === apiUrl;
  const loading = !isCurrent;
  const blobUrl = isCurrent ? loaded.blobUrl : null;
  const error = isCurrent ? loaded.error : null;

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;

    fetch(apiUrl, { credentials: "same-origin", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const msg = await res.text().catch(() => "");
          throw new Error(msg || `Failed to load PDF (${res.status})`);
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const pdfBlob = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(pdfBlob);
        setLoaded({ url: apiUrl, blobUrl: createdUrl, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          url: apiUrl,
          blobUrl: null,
          error: err instanceof Error ? err.message : "Could not load PDF preview.",
        });
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [apiUrl]);

  return (
    <div className={cn("overflow-hidden rounded-md border border-slate-200 bg-surface", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
        <span className="truncate font-medium text-slate-700" title={pdfFileName}>
          {paperCode} · {pdfFileName}
        </span>
        <div className="flex items-center gap-2">
          <a
            href={`${apiUrl}?inline=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-indigo-600 hover:underline"
          >
            Open in tab
          </a>
          <a href={apiUrl} download className="font-medium text-slate-600 hover:underline">
            Download
          </a>
        </div>
      </div>
      {loading && (
        <div className="flex h-64 items-center justify-center bg-slate-50 text-xs text-slate-500">
          Loading PDF preview…
        </div>
      )}
      {error && (
        <div className="space-y-2 bg-rose-50/70 p-4 text-xs text-rose-700">
          <p>{error}</p>
          <a href={apiUrl} download className="inline-block font-medium text-indigo-700 underline">
            Download PDF instead
          </a>
        </div>
      )}
      {!loading && !error && blobUrl && (
        <iframe
          src={blobUrl}
          title={`PDF preview for ${paperCode}: ${pdfFileName}`}
          className={cn("w-full bg-slate-100", heightClass)}
        />
      )}
    </div>
  );
}
