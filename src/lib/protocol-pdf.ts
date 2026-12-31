import "server-only";
import type { ProtocolDocumentPage } from "./protocol-import";

export async function extractProtocolPagesFromFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<{ pages: ProtocolDocumentPage[]; warning?: string }> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".txt") || lower.endsWith(".md")) {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const { splitProtocolPages } = await import("./protocol-import");
    const pages = splitProtocolPages(text);
    return pages.length > 0
      ? { pages }
      : { pages: [], warning: "The uploaded file appears empty. Paste sections or switch to manual entry." };
  }

  if (lower.endsWith(".pdf")) {
    try {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const loadingTask = pdfjs.getDocument({
        data: bytes.slice(),
        useSystemFonts: true,
      });
      const doc = await loadingTask.promise;
      const pages: ProtocolDocumentPage[] = [];
      const maxPages = Math.min(doc.numPages, 40);
      const { reconstructPdfPageLines } = await import("./protocol-import");
      for (let i = 1; i <= maxPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        const text = reconstructPdfPageLines(
          content.items.map((item) =>
            "str" in item
              ? { str: item.str, hasEOL: item.hasEOL, transform: item.transform }
              : { str: "" },
          ),
        );
        if (text) pages.push({ page: i, text });
      }
      await loadingTask.destroy();
      if (pages.length === 0) {
        return {
          pages: [],
          warning: "No selectable text found in this PDF (it may be scanned). Switch to structured or manual entry.",
        };
      }
      return { pages };
    } catch {
      return {
        pages: [],
        warning: "Could not read text from this PDF automatically. Switch to structured or manual entry.",
      };
    }
  }

  return {
    pages: [],
    warning: "Unsupported file format. Upload a PDF, TXT, or Markdown file, or switch to manual entry.",
  };
}
