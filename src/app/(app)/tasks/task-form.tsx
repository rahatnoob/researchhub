// The task form, used to add a task (on the project page) and to
// edit one (on the task page). Dropdowns only list project members
// and this project's milestones; the server checks that again.
"use client";

import { useActionState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { createTask, updateTask } from "./actions";

type Option = { id: string; name: string };

type Props = {
  projectId: string;
  members: Option[];
  milestones: Option[];
  task?: {
    id: string;
    title: string;
    description: string | null;
    assigneeId: string | null;
    priority: string;
    startDate?: Date | null;
    dueDate: Date | null;
    milestoneId: string | null;
  };
};

const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export function TaskForm({ projectId, members, milestones, task }: Props) {
  const [state, formAction, pending] = useActionState(task ? updateTask : createTask, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true }); // success/errors as a toast
  useCloseOnSuccess(state); // when inside a dialog, close it after saving

  return (
    // `key` resets the fields after a successful add
    <form action={formAction} className="space-y-3" key={state?.success}>
      <FormMessage error={state?.message} />
      <input type="hidden" name="projectId" value={projectId} />
      {task && <input type="hidden" name="taskId" value={task.id} />}
      <Field label="Task title" name="title" required defaultValue={v?.title ?? task?.title} errors={state?.errors?.title} />
      <TextAreaField
        label="Description"
        name="description"
        rows={2}
        defaultValue={v?.description ?? task?.description ?? ""}
        errors={state?.errors?.description}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label="Assignee"
          name="assigneeId"
          placeholder="Unassigned"
          options={members.map((m) => ({ value: m.id, label: m.name }))}
          defaultValue={v?.assigneeId ?? task?.assigneeId ?? ""}
          errors={state?.errors?.assigneeId}
        />
        <SelectField
          label="Priority"
          name="priority"
          options={PRIORITIES}
          defaultValue={v?.priority ?? task?.priority ?? "medium"}
          errors={state?.errors?.priority}
        />
        <Field
          label="Start date"
          name="startDate"
          type="date"
          defaultValue={v?.startDate ?? toDateInput(task?.startDate)}
          errors={state?.errors?.startDate}
          hint="Optional. Where its bar starts on the timeline."
        />
        <Field
          label="Due date"
          name="dueDate"
          type="date"
          defaultValue={v?.dueDate ?? toDateInput(task?.dueDate)}
          errors={state?.errors?.dueDate}
        />
        <SelectField
          label="Milestone"
          name="milestoneId"
          placeholder="No milestone"
          options={milestones.map((m) => ({ value: m.id, label: m.name }))}
          defaultValue={v?.milestoneId ?? task?.milestoneId ?? ""}
          errors={state?.errors?.milestoneId}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : task ? "Save task" : "Create task"}
      </Button>
    </form>
  );
}
