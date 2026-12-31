// Attach a file to a task (tenant-scoped).
"use client";

import { useActionState, useState, useTransition } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { uploadResearchDrive } from "@/lib/upload-research-drive";
import type { FormState } from "@/lib/form-state";
import {
  ACCEPT_ATTRIBUTE,
  ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  extensionOf,
  safeBaseName,
  tenantAttachmentPrefix,
} from "@/lib/attachments";
import { registerAttachment, uploadAttachment } from "./actions";

export function AttachmentForm({
  tenantSlug,
  tenantId,
  taskId,
  directUpload: blobUpload,
  driveUpload = false,
}: {
  tenantSlug: string;
  tenantId: string;
  taskId: string;
  directUpload: boolean;
  driveUpload?: boolean;
}) {
  const directUpload = driveUpload || blobUpload;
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
    if (file.size > (driveUpload ? MAX_RESEARCH_UPLOAD : MAX_ATTACHMENT_BYTES)) return setDirectState({ errors: { file: [driveUpload ? "The file is bigger than 95 MiB" : "The file is bigger than 20 MB"] } });
    const ext = extensionOf(file.name);
    if (!ext) return setDirectState({ errors: { file: ["That kind of file isn't allowed"] } });
    setDirectState(undefined);
    setProgress(0);
    try {
      const pathname = driveUpload
        ? await uploadResearchDrive(tenantSlug, "attachment", taskId, file, { onProgress: setProgress })
        : await (async () => {
            const { upload } = await import("@vercel/blob/client");
            return (await upload(`${tenantAttachmentPrefix(tenantId, taskId)}${safeBaseName(file.name)}.${ext}`, file, {
              access: "private",
              handleUploadUrl: `/api/t/${tenantSlug}/uploads/attachment`,
              clientPayload: taskId,
              contentType: ATTACHMENT_TYPES[ext].mime,
              multipart: file.size > 5 * 1024 * 1024,
              onUploadProgress: ({ percentage }) => setProgress(Math.round(percentage)),
            })).pathname;
          })();
      const register = new FormData();
      register.set("tenantSlug", tenantSlug);
      register.set("taskId", taskId);
      register.set("pathname", pathname);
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
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="taskId" value={taskId} />
      <Field
        label="Attach a file"
        name="file"
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        required
        errors={shown?.errors?.file}
        hint={`PDF, images, CSV, TXT, ZIP, Word or Excel. Up to ${driveUpload ? "95 MiB" : "20 MB"}.`}
      />
      {progress !== null && <p className="text-xs text-slate-500">Uploading… {progress}%</p>}
      <Button type="submit" variant="secondary" disabled={busy} className="px-3 py-1.5">
        {busy ? (registering ? "Checking..." : "Uploading...") : "Attach"}
      </Button>
    </form>
  );
}
