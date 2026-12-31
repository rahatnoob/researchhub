// =============================================================
// TASK ATTACHMENT RULES — shared by the upload form, the upload
// token route and the server actions. (No secrets: the browser may import it.)
//
// What a file IS is decided from its first bytes ("magic bytes"), never
// from its name or what the browser says. The name's extension must then
// agree, so an .exe renamed to .png (it starts with "MZ") is refused.
// =============================================================

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_ATTACHMENTS_PER_TASK = 30;
export const TEXT_CHECK_BYTES = 64 * 1024; // how much of a .txt/.csv is checked to be real text

export const ATTACHMENT_TYPES = {
  pdf: { mime: "application/pdf", label: "PDF" },
  png: { mime: "image/png", label: "PNG image" },
  jpg: { mime: "image/jpeg", label: "JPEG image" },
  jpeg: { mime: "image/jpeg", label: "JPEG image" },
  webp: { mime: "image/webp", label: "WebP image" },
  csv: { mime: "text/csv", label: "CSV" },
  txt: { mime: "text/plain", label: "Text" },
  zip: { mime: "application/zip", label: "ZIP" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel" },
} as const;
export type AttachmentExt = keyof typeof ATTACHMENT_TYPES;

export const ACCEPT_ATTRIBUTE = Object.keys(ATTACHMENT_TYPES).map((e) => `.${e}`).join(",");

export function extensionOf(fileName: string): AttachmentExt | null {
  const ext = fileName.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1];
  return ext && Object.hasOwn(ATTACHMENT_TYPES, ext) ? (ext as AttachmentExt) : null;
}

// Multi-tenant namespaced folder of one task's files
export function tenantAttachmentPrefix(tenantId: string, taskId: string) {
  return `tenants/${tenantId}/tasks/${taskId}/`;
}

// "Results (final).XLSX" → "results-final" (for the storage key only)
export function safeBaseName(name: string) {
  return (
    name
      .replace(/\.[^.]*$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "file"
  );
}

const startsWith = (b: Uint8Array, bytes: number[], at = 0) => bytes.every((v, i) => b[at + i] === v);

// Text files: valid UTF-8 (an optional BOM is fine) with no NUL or other
// binary control characters. `complete` = we have the whole file, so a
// multi-byte character cut off at the end is an error, not just our cut.
function looksLikeText(bytes: Uint8Array, complete: boolean) {
  let b = bytes;
  if (!complete && b.length >= TEXT_CHECK_BYTES) {
    // Don't fail on a character cut in half by our own read limit
    let cut = b.length;
    while (cut > b.length - 4 && (b[cut - 1] & 0xc0) === 0x80) cut--;
    if (cut > 0 && b[cut - 1] >= 0xc0) cut--;
    b = b.slice(0, cut);
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(b);
    return !/[\u0000-\u0008\u000B\u000E-\u001F\u007F]/.test(text);
  } catch {
    return false;
  }
}

// The real type of the file, given its name and its first bytes (at least
// TEXT_CHECK_BYTES for text files), or an error message.
export function detectAttachment(fileName: string, firstBytes: Uint8Array, complete: boolean): { ext: AttachmentExt; mime: string } | { error: string } {
  const ext = extensionOf(fileName);
  if (!ext) return { error: "That kind of file isn't allowed. Use PDF, PNG, JPEG, WebP, CSV, TXT, ZIP, DOCX or XLSX." };
  const b = firstBytes;
  const ok =
    ext === "pdf"
      ? startsWith(b, [0x25, 0x50, 0x44, 0x46]) // %PDF
      : ext === "png"
        ? startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        : ext === "jpg" || ext === "jpeg"
          ? startsWith(b, [0xff, 0xd8, 0xff])
          : ext === "webp"
            ? startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8) // RIFF....WEBP
            : ext === "zip" || ext === "docx" || ext === "xlsx"
              ? startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || (ext === "zip" && startsWith(b, [0x50, 0x4b, 0x05, 0x06])) // PK.. (empty zip too)
              : looksLikeText(b, complete); // csv, txt
  if (!ok) return { error: `This file isn't really a ${ATTACHMENT_TYPES[ext].label} file.` };
  return { ext, mime: ATTACHMENT_TYPES[ext].mime };
}
