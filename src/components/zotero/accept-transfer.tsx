"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FormMessage } from "@/components/ui";
import { copyGroupPdfPart } from "./transfer-actions";

export function AcceptPdfTransfer({ slug, groupId, fileId, transferId, started, policyMove }: {
  slug: string; groupId: string; fileId: string; transferId: string; started: boolean; policyMove: boolean;
}) {
  const router = useRouter();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  async function accept() {
    setProgress(0);
    setError(undefined);
    let previous = -1;
    try {
      for (;;) {
        const step = await copyGroupPdfPart(slug, groupId, fileId, transferId);
        if ("error" in step) throw new Error(step.error);
        if (step.done) {
          setDone(true);
          router.refresh();
          return;
        }
        if (step.received <= previous) throw new Error("The copy stopped progressing. Resume to retry.");
        previous = step.received;
        setProgress(Math.round(step.received / step.size * 100));
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The copy was interrupted.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="space-y-2">
      {done ? <p role="status">Transfer complete.</p> : (
        <Button type="button" variant="secondary" disabled={progress !== null} onClick={() => void accept()}>
          {progress !== null ? `Copying… ${progress}%` : started || error ? "Resume transfer" : policyMove ? "Accept and move PDF" : "Accept and copy to my Drive"}
        </Button>
      )}
      <FormMessage error={error} />
    </div>
  );
}
