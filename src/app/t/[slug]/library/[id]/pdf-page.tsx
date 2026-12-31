"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import "./reader.css";

export function PdfPage({
  src,
  page,
  zoom,
  ready,
  quotes,
  select,
}: {
  src: string;
  page: number;
  zoom: number;
  ready: (count: number) => void;
  quotes: string[];
  select: (text: string) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dead = false;
    let destroy = () => {};
    import("pdfjs-dist")
      .then(async (lib) => {
        if (dead) return;
        lib.GlobalWorkerOptions.workerSrc = "/api/pdf-worker?v=" + lib.version;
        const task = lib.getDocument({ url: src, useWasm: false, disableFontFace: true, disableRange: true });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        if (!dead) {
          ready(doc.numPages);
          setPdf(doc);
        }
      })
      .catch(() => {
        if (!dead) setError("The PDF could not be opened. Check your access or open the original file.");
      });
    return () => {
      dead = true;
      destroy();
    };
  }, [src, ready]);
  useEffect(() => {
    if (!pdf || !mount.current || !frame.current) return;
    const host = mount.current,
      box = frame.current;
    let cancel = () => {};
    let lastWidth = 0;
    const paint = () => {
      if (lastWidth === box.clientWidth) return;
      lastWidth = box.clientWidth;
      cancel();
      let stopped = false,
        abort = () => {};
      cancel = () => {
        stopped = true;
        abort();
      };
      void Promise.all([pdf.getPage(page), import("pdfjs-dist")])
        .then(async ([sheet, lib]) => {
          if (stopped) return;
          const original = sheet.getViewport({ scale: 1 });
          const scale = Math.min(
            ((box.clientWidth - 24) / original.width) * zoom,
            4800 / Math.max(original.width, original.height),
          );
          const viewport = sheet.getViewport({ scale });
          const canvas = document.createElement("canvas"),
            layer = document.createElement("div");
          const density = Math.min(devicePixelRatio || 1, 2, 5400 / Math.max(viewport.width, viewport.height));
          canvas.width = viewport.width * density;
          canvas.height = viewport.height * density;
          canvas.style.width = viewport.width + "px";
          canvas.style.height = viewport.height + "px";
          host.style.setProperty("--total-scale-factor", String(scale));
          layer.className = "paper-text";
          host.replaceChildren(canvas, layer);
          const task = sheet.render({ canvas, viewport, transform: [density, 0, 0, density, 0, 0] });
          const text = new lib.TextLayer({ textContentSource: sheet.streamTextContent(), container: layer, viewport });
          abort = () => {
            task.cancel();
            text.cancel();
          };
          await Promise.all([task.promise, text.render()]);
          if (!stopped) {
            setRendered((n) => n + 1);
            box.scrollTop = 0;
          }
        })
        .catch(() => {
          if (!stopped) setError("This page could not be rendered. Try opening the original PDF.");
        });
    };
    const observer = new ResizeObserver(paint);
    observer.observe(box);
    paint();
    return () => {
      observer.disconnect();
      cancel();
      host.replaceChildren();
    };
  }, [pdf, page, zoom]);
  useEffect(() => {
    if (!mount.current || !CSS.highlights) return;
    const nodes = Array.from(mount.current.querySelectorAll(".paper-text span"))
      .map((el) => el.firstChild)
      .filter((n): n is Text => n instanceof Text);
    const text = nodes.map((n) => n.data).join("");
    const highlight = new Highlight();
    for (const quote of quotes) {
      const start = text.indexOf(quote.replace(/\n/g, ""));
      if (start < 0) continue;
      let offset = 0;
      const end = start + quote.replace(/\n/g, "").length;
      for (const node of nodes) {
        if (offset < end && offset + node.length > start) {
          const range = new Range();
          range.setStart(node, Math.max(0, start - offset));
          range.setEnd(node, Math.min(node.length, end - offset));
          highlight.add(range);
        }
        offset += node.length;
      }
    }
    CSS.highlights.set("reader-quotes", highlight);
    return () => {
      CSS.highlights.delete("reader-quotes");
    };
  }, [rendered, quotes]);
  return (
    <div ref={frame} className="max-h-[74vh] min-h-60 overflow-auto bg-slate-200 p-3">
      {error ? (
        <p role="alert" className="p-6">
          {error}
        </p>
      ) : (
        !pdf && (
          <p role="status" className="p-6">
            Opening PDF…
          </p>
        )
      )}
      <div
        ref={mount}
        className="relative mx-auto w-fit bg-white shadow-md"
        onPointerUp={() => {
          const selection = window.getSelection();
          if (
            selection?.anchorNode &&
            mount.current?.contains(selection.anchorNode) &&
            selection.focusNode &&
            mount.current.contains(selection.focusNode) &&
            selection.toString().trim()
          )
            select(selection.toString().trim());
        }}
      />
    </div>
  );
}
