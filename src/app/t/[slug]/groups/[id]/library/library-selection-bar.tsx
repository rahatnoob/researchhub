"use client";

import { useEffect, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { bulkDeleteReferences } from "./actions";

export function LibrarySelectionBar({
  tenantSlug,
  groupId,
  exportUrl,
  totalCount,
  canManage,
}: {
  tenantSlug: string;
  groupId: string;
  exportUrl: string;
  totalCount: number;
  canManage: boolean;
}) {
  const toast = useToast();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const sync = () => {
      const checked = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[form="export-form"][name="id"]:checked'),
      ).map((el) => el.value);
      setSelectedIds(checked);
    };
    sync();
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, [totalCount]);

  const allSelected = totalCount > 0 && selectedIds.length === totalCount;
  const toggleAll = (checked: boolean) => {
    const boxes = document.querySelectorAll<HTMLInputElement>('input[form="export-form"][name="id"]');
    boxes.forEach((box) => {
      box.checked = checked;
    });
    setSelectedIds(checked ? Array.from(boxes).map((b) => b.value) : []);
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        `Delete ${selectedIds.length} selected reference${selectedIds.length === 1 ? "" : "s"}? They will also be removed from projects, papers, and linked systematic review studies.`,
      )
    ) {
      return;
    }
    const fd = new FormData();
    fd.set("tenantSlug", tenantSlug);
    fd.set("groupId", groupId);
    for (const id of selectedIds) fd.append("id", id);
    startTransition(async () => {
      const res = await bulkDeleteReferences(fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        toggleAll(false);
      }
    });
  };

  return (
    <form id="export-form" action={exportUrl} method="get" className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="group" value={groupId} />
      {totalCount > 0 && (
        <label className="mr-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) => toggleAll(e.target.checked)}
            className="size-4 accent-indigo-600"
          />
          Select all
        </label>
      )}
      <Button type="submit" variant="secondary" disabled={selectedIds.length === 0} className="px-3 py-1.5">
        Export selected (.bib)
      </Button>
      {canManage && selectedIds.length > 0 && (
        <Button type="button" variant="danger" disabled={pending} onClick={handleBulkDelete} className="px-3 py-1.5">
          {pending ? "Deleting..." : `Delete selected (${selectedIds.length})`}
        </Button>
      )}
      <a
        href={`${exportUrl}?group=${groupId}`}
        className="inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium text-indigo-600 hover:bg-indigo-50"
        download
      >
        Export all
      </a>
    </form>
  );
}
