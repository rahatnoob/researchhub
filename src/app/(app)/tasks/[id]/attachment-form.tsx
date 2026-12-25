// Attach a file to a task. Same two modes as manuscript uploads:
// through the server action (development, tests) or straight to Vercel
// Blob with a short-lived token (the live site). The server checks the
// file's real bytes either way.
"use client";

import { useActionState, useState, useTransition } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import type { FormState } from "@/lib/form-state";
import { ACCEPT_ATTRIBUTE, ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, attachmentPrefix, extensionOf, safeBaseName } from "@/lib/attachments";
import { registerAttachment, uploadAttachment } from "./actions";

export function AttachmentForm({ taskId, directUpload }: { taskId: string; directUpload: boolean }) {
  const [state, formAction, pending] = useActionState(uploadAttachment, undefined);
  const [directState, setDirectState] = useState<FormState>(undefined);
  const [progress, setProgress] = useState<number | null>(null);
  const [registering, startRegistering] = useTransition();
  const shown = directUpload ? directState : state;
  useResultToast(shown, { inlineErrors: true });
  const busy = directUpload ? progress !== null || registering : pending;

  async function uploadDirectly(form: HTMLFormElement) {
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || file.size === 0) return setDirectState({ errors: { file: ["Choose a file"] } });
    if (file.size > MAX_ATTACHMENT_BYTES) return setDirectState({ errors: { file: ["The file is bigger than 20 MB"] } });
    const ext = extensionOf(file.name);
    if (!ext) return setDirectState({ errors: { file: ["That kind of file isn't allowed"] } });
    setDirectState(undefined);
    setProgress(0);
    try {
      const { upload } = await import("@vercel/blob/client");
      const blob = await upload(`${attachmentPrefix(taskId)}${safeBaseName(file.name)}.${ext}`, file, {
        access: "private",
        handleUploadUrl: "/api/uploads/attachment",
        clientPayload: taskId,
        contentType: ATTACHMENT_TYPES[ext].mime,
        multipart: file.size > 5 * 1024 * 1024,
        onUploadProgress: ({ percentage }) => setProgress(Math.round(percentage)),
      });
      const register = new FormData();
      register.set("taskId", taskId);
      register.set("pathname", blob.pathname);
      register.set("fileName", file.name);
      startRegistering(async () => {
        const result = await registerAttachment(undefined, register);
        setDirectState(result);
        if (result?.success) form.reset();
      });
    } catch (err) {
      setDirectState({ message: err instanceof Error ? err.message : "The upload failed. Please try again." });
    } finally {
      setProgress(null);
    }
  }

  return (
    <form
      action={directUpload ? undefined : formAction}
      onSubmit={
        directUpload
          ? (e) => {
              e.preventDefault();
              void uploadDirectly(e.currentTarget);
            }
          : undefined
      }
      className="mt-3 space-y-2"
    >
      <FormMessage error={shown?.message} />
      <input type="hidden" name="taskId" value={taskId} />
      <Field
        label="Attach a file"
        name="file"
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        required
        errors={shown?.errors?.file}
        hint="PDF, images (PNG, JPEG, WebP), CSV, TXT, ZIP, Word or Excel; up to 20 MB."
      />
      {progress !== null && <p className="text-xs text-slate-500">Uploading… {progress}%</p>}
      <Button type="submit" variant="secondary" disabled={busy} className="px-3 py-1.5">
        {busy ? (registering ? "Checking..." : "Uploading...") : "Attach"}
      </Button>
    </form>
  );
}
