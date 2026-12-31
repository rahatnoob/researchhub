// Shared layout for /login and /register: a centered card with the logo.
// The "(auth)" folder name in brackets groups these pages without
// adding "/auth" to the URL.

import Link from "next/link";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { Logo } from "@/components/logo";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const settings = await getPlatformSettingsCached();
  const primary = !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-8">
        <Logo tenant={primary ?? undefined} withText withDescription={!!primary} />
      </div>
      <div className="w-full max-w-md">{children}</div>
      <Link href="/privacy" className="mt-6 text-sm underline">Google Drive privacy</Link>
    </main>
  );
}
