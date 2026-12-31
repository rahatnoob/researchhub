// Upload a new manuscript version (tenant-scoped).
"use client";

import { useActionState, useState, useTransition } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { uploadResearchDrive } from "@/lib/upload-research-drive";
import type { FormState } from "@/lib/form-state";
import { MAX_PDF_BYTES, safeFileName, tenantUploadPrefix } from "@/lib/uploads";
import { registerUploadedVersion, uploadVersion } from "../actions";

export function UploadForm({
  tenantSlug,
  tenantId,
  submissionId,
  directUpload: blobUpload,
  driveUpload = false,
}: {
  tenantSlug: string;
  tenantId: string;
  submissionId: string;
  directUpload: boolean;
  driveUpload?: boolean;
}) {
  const directUpload = driveUpload || blobUpload;
  const [state, formAction, pending] = useActionState(uploadVersion, undefined);
  const [directState, setDirectState] = useState<FormState>(undefined);
  const [progress, setProgress] = useState<number | null>(null);
  const [registering, startRegistering] = useTransition();
  const shown = directUpload ? directState : state;
  useResultToast(shown, { inlineErrors: true });
  const busy = directUpload ? progress !== null || registering : pending;

  async function uploadDirectly(form: HTMLFormElement) {
    const data = new FormData(form);
    const file = data.get("file");
    const note = String(data.get("note") ?? "");
    if (!(file instanceof File) || file.size === 0) return setDirectState({ errors: { file: ["Choose a PDF file"] }, values: { note } });
    if (file.size > (driveUpload ? MAX_RESEARCH_UPLOAD : MAX_PDF_BYTES)) return setDirectState({ errors: { file: [driveUpload ? "The file is bigger than 95 MiB" : "The file is bigger than 20 MB"] }, values: { note } });
    if (file.type !== "application/pdf") return setDirectState({ errors: { file: ["Only PDF files can be uploaded"] }, values: { note } });

    setDirectState(undefined);
    setProgress(0);
    try {
      const pathname = driveUpload
        ? await uploadResearchDrive(tenantSlug, "manuscript", submissionId, file, { onProgress: setProgress })
        : await (async () => {
            const { upload } = await import("@vercel/blob/client");
            return (await upload(`${tenantUploadPrefix(tenantId, submissionId)}${safeFileName(file.name)}.pdf`, file, {
              access: "private",
              handleUploadUrl: `/api/t/${tenantSlug}/uploads/manuscript`,
              clientPayload: submissionId,
              contentType: "application/pdf",
              multipart: file.size > 5 * 1024 * 1024,
              onUploadProgress: ({ percentage }) => setProgress(Math.round(percentage)),
            })).pathname;
          })();
      const register = new FormData();
      register.set("tenantSlug", tenantSlug);
      register.set("submissionId", submissionId);
      register.set("pathname", pathname);
      register.set("fileName", file.name);
      register.set("note", note);
      startRegistering(async () => {
        const result = await registerUploadedVersion(undefined, register);
        setDirectState(result);
        if (result?.success) form.reset();
      });
    } catch (err) {
      setDirectState({ message: err instanceof Error ? err.message : "The upload failed. Please try again.", values: { note } });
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
      className="space-y-3"
    >
      <FormMessage error={shown?.message} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="submissionId" value={submissionId} />
      <Field
        label="Manuscript PDF"
        name="file"
        type="file"
        accept="application/pdf,.pdf"
        required
        errors={shown?.errors?.file}
        hint={driveUpload ? "PDF only, up to 95 MiB." : "PDF only, up to 20 MB."}
      />
      <Field
        label="Note (optional)"
        name="note"
        maxLength={500}
        placeholder="What changed in this version?"
        defaultValue={shown?.values?.note}
        errors={shown?.errors?.note}
      />
      {progress !== null && (
        <div>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Upload progress"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">Uploading… {progress}%</p>
        </div>
      )}
      <Button type="submit" disabled={busy} className="px-3 py-1.5">
        {busy ? (registering ? "Checking..." : "Uploading...") : "Upload version"}
      </Button>
    </form>
  );
}
