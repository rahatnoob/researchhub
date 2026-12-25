// Buttons to change a task's status. The page passes in only the
// moves this user may make; the server checks again anyway.
"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { STATUS_LABEL, type TaskStatus } from "@/lib/task-rules";
import { moveTask } from "../actions";

export function StatusButtons({ taskId, current, allowed }: { taskId: string; current: TaskStatus; allowed: TaskStatus[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toast = useToast();

  if (allowed.length === 0) return <p className="text-sm text-slate-500">You can&apos;t change this task&apos;s status.</p>;

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {allowed.map((s) => (
          <Button
            key={s}
            type="button"
            variant={s === "done" ? "primary" : "secondary"}
            disabled={pending}
            className="px-3 py-1.5"
            onClick={() =>
              startTransition(async () => {
                setError(null);
                const result = await moveTask(taskId, s);
                if (result.error) setError(result.error);
                else toast.success(`Moved to ${STATUS_LABEL[s]}`);
              })
            }
          >
            {/* Sending a task back from review is the supervisor asking for changes */}
            {current === "in_review" && s === "in_progress" ? "Request changes" : `Move to ${STATUS_LABEL[s]}`}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
