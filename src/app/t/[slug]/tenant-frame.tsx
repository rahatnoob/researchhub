"use client";

import { useSelectedLayoutSegments } from "next/navigation";

export function TenantFrame({ children, workspace }: { children: React.ReactNode; workspace: React.ReactNode }) {
  const [section, review] = useSelectedLayoutSegments();
  return (section === "reviews" || section === "library") && review && review !== "new" ? workspace : children;
}
