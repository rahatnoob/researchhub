import "server-only";
import type { zoteroFiles } from "@/db/schema";
import { pdfHeaders, pdfRange } from "@/lib/pdf-range";
import { driveFileRecord, fetchDriveFile } from "@/lib/research-drive";
import { readFile } from "@/lib/storage";
import { isResearchDriveKey } from "@/lib/storage-drive-key";
import { PART } from "@/lib/zotero";

type ZoteroFile = typeof zoteroFiles.$inferSelect;

export async function viewZoteroPdf(file: ZoteroFile, request: Request) {
  if ((!file.groupId && !file.personalLibrary) || !/\.pdf$/i.test(file.name) || file.received !== file.size) return new Response(null, { status: 404 });
  const range = pdfRange(request.headers.get("range"), file.size);
  if (!range) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}`, "Cache-Control": "no-store" } });
  }
  const headers = pdfHeaders(file.name, file.size, range);
  const status = range.partial ? 206 : 200;
  const key = file.parts[0];
  if (key && isResearchDriveKey(key)) {
    const record = await driveFileRecord(key);
    if (!record?.claimedAt || record.size !== file.size) return new Response(null, { status: 404 });
    const source = await fetchDriveFile(record, range.partial ? `bytes=${range.start}-${range.end}` : undefined).catch(() => null);
    if (!source?.body || source.status !== status) {
      await source?.body?.cancel();
      return new Response(null, { status: 404 });
    }
    return new Response(source.body, { headers, status });
  }
  const end = Math.floor(range.end / PART);
  if (!key || !file.parts[end]) return new Response(null, { status: 404 });
  let next = Math.floor(range.start / PART);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next > end) return controller.close();
      const index = next++;
      const part = await readFile(file.parts[index]);
      if (!part) throw new Error("Missing PDF part");
      const expected = Math.min(PART, file.size - index * PART);
      if (part.size !== expected) {
        await part.stream.cancel();
        throw new Error("Incorrect PDF part size");
      }
      const bytes = new Uint8Array(await new Response(part.stream).arrayBuffer());
      if (bytes.length !== expected) throw new Error("Truncated PDF part");
      const startInPart = Math.max(0, range.start - index * PART);
      const endInPart = Math.min(bytes.length, range.end - index * PART + 1);
      controller.enqueue(bytes.subarray(startInPart, endInPart));
    },
  });
  return new Response(stream, { headers, status });
}
