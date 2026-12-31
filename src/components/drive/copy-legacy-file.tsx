"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FormMessage } from "@/components/ui";
import type { MigrationKind } from "@/lib/research-migration-target";
import { migrateResearchFile } from "./legacy-actions";

export function CopyLegacyFile({ slug, kind, id }: { slug: string; kind: MigrationKind; id: string }) {
  const router = useRouter();
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  async function copy() {
    setProgress("Starting copy…");
    setError(undefined);
    let previous = -1;
    try {
      for (;;) {
        const step = await migrateResearchFile(slug, kind, id);
        if ("error" in step) throw new Error(step.error);
        if (step.done) {
          setDone(true);
          router.refresh();
          return;
        }
        if (step.uploaded + step.verified <= previous) throw new Error("The copy stopped progressing. Resume to retry.");
        previous = step.uploaded + step.verified;
        setProgress(step.uploaded < step.size
          ? `Copying… ${Math.round(step.uploaded / step.size * 100)}%`
          : `Verifying… ${Math.round(step.verified / step.size * 100)}%`);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The migration was interrupted.");
    } finally {
      setProgress(undefined);
    }
  }

  return (
    <div className="text-sm">
      {done ? <p role="status">Drive copy verified.</p> : (
        <Button type="button" variant="secondary" disabled={!!progress} onClick={() => void copy()}>
          {progress ?? (error ? "Resume copy" : "Copy to Google Drive")}
        </Button>
      )}
      <FormMessage error={error} />
    </div>
  );
}
