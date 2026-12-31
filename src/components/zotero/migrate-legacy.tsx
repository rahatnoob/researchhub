"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FormMessage } from "@/components/ui";
import { copyLegacyZoteroPart } from "./migration-actions";

export function MigrateLegacyPdf({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<number | null>(null);

  async function copy() {
    setProgress(0);
    setError(undefined);
    let previous = -1;
    try {
      for (;;) {
        const result = await copyLegacyZoteroPart(id);
        if ("error" in result) throw new Error(result.error);
        if (result.done) {
          router.refresh();
          return;
        }
        if (result.received <= previous) throw new Error("The copy stopped progressing. Resume to retry.");
        previous = result.received;
        setProgress(Math.round(result.received / result.size * 100));
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The copy was interrupted.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="mt-2 text-sm">
      <Button variant="secondary" type="button" disabled={progress !== null} onClick={() => void copy()}>
        {progress !== null ? `Copying… ${progress}%` : error ? "Resume Drive copy" : "Copy to Google Drive"}
      </Button>
      <FormMessage error={error} />
    </div>
  );
}
