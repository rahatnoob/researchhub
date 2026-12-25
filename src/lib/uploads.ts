// Shared upload rules, used by the upload route, the server actions
// and the upload form. (No secrets here, so the browser may import it.)

export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB

// Every manuscript file of a submission lives in this folder
export function uploadPrefix(submissionId: string) {
  return `submissions/${submissionId}/`;
}

// "My Paper (final).PDF" → "my-paper-final", safe to use in a file name
export function safeFileName(name: string) {
  return (
    name
      .replace(/\.pdf$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "manuscript"
  );
}
