"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, FormMessage } from "@/components/ui";
import { MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { uploadResearchDrive } from "@/lib/upload-research-drive";

export function LibraryPdfUpload({ slug, groupId }: { slug: string; groupId: string | null }) {
  const router = useRouter();
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.size || !/\.pdf$/i.test(file.name) || file.size > MAX_RESEARCH_UPLOAD) {
      setError("Choose a PDF file up to 95 MiB.");
      return;
    }
    setError(undefined);
    setMessage(undefined);
    setProgress(0);
    try {
      await uploadResearchDrive(slug, "library", groupId ?? "personal", file, { onProgress: setProgress });
      form.reset();
      setMessage("PDF uploaded.");
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The Drive upload failed.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <form onSubmit={upload} className="space-y-3">
      <Field name="file" type="file" label={groupId ? "Add a group PDF" : "Add a personal PDF"} accept="application/pdf,.pdf" required />
      <p className="text-sm">{groupId ? "Authorized group members can read this PDF." : "This PDF starts private."}</p>
      <FormMessage error={error} />
      {message && <p role="status">{message}</p>}
      {progress !== null && <p role="status">Uploading… {progress}%</p>}
      <Button type="submit" disabled={progress !== null}>Upload PDF</Button>
    </form>
  );
}
