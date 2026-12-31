import { DRIVE_UPLOAD_PART } from "./storage-drive-key";

async function readResult(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "The Drive upload failed. Please try again.");
  return result;
}

export async function uploadResearchDrive(
  slug: string,
  kind: "manuscript" | "attachment" | "study" | "library",
  id: string,
  file: File,
  options: { studyId?: string; onProgress?: (percent: number) => void } = {},
): Promise<string> {
  const route = `/api/t/${encodeURIComponent(slug)}/uploads/drive`;
  const { ticket } = await readResult(await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, id, studyId: options.studyId, name: file.name, size: file.size }),
  }));
  for (let offset = 0; offset < file.size; offset += DRIVE_UPLOAD_PART) {
    const end = Math.min(offset + DRIVE_UPLOAD_PART, file.size);
    const { received, pathname } = await readResult(await fetch(route, {
      method: "PUT",
      headers: { "x-upload-ticket": ticket, "x-upload-offset": String(offset) },
      body: file.slice(offset, end),
    }));
    if (received !== end) throw new Error("Google Drive did not confirm the uploaded bytes.");
    options.onProgress?.(Math.round(received / file.size * 100));
    if (pathname && end === file.size) return pathname;
  }
  throw new Error("Google Drive did not return a file.");
}
