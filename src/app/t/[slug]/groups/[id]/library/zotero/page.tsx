import { notFound } from "next/navigation";
import { ZoteroStorage } from "@/components/zotero/storage";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantLibraryAccess } from "@/lib/library";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ page?: string; file?: string }>;
}) {
  const { slug, id } = await params;
  const ctx = await requireTenantAccess(slug);
  if (!(await getTenantLibraryAccess(ctx, id))?.canView) notFound();
  const { page, file } = await searchParams;
  return <ZoteroStorage groupId={id} file={file} page={Number(page)} />;
}
