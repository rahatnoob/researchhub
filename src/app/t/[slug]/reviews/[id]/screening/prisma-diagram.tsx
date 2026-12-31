"use client";

import { renderPrismaSvg, type PrismaCounts } from "@/lib/prisma";
import Image from "next/image";

export function PrismaDiagram({ counts }: { counts: PrismaCounts }) {
  const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(renderPrismaSvg(counts));
  function download() {
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 2760;
      canvas.height = 1860;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const link = document.createElement("a");
      link.download = "prisma-flow.png";
      link.href = canvas.toDataURL("image/png");
      link.click();
    };
    img.src = src;
  }
  return (
    <div>
      <button type="button" className="mb-2 text-sm text-indigo-700 underline print:hidden" onClick={download}>
        Download PNG
      </button>
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3">
        <Image
          unoptimized
          width={920}
          height={620}
          src={src}
          alt={`PRISMA 2020 flow diagram: ${counts.totalIncluded} studies included`}
          className="mx-auto w-full min-w-[760px] max-w-4xl print:min-w-0"
        />
      </div>
    </div>
  );
}
