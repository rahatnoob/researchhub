import type { Metadata } from "next";
import { headers } from "next/headers";
import { getPlatformSettingsCached, getPrimaryTenantCached, getTenantFromPath } from "@/lib/tenant";
import { getTheme, themeClass } from "@/lib/theme";
import "./globals.css";

// Neutral platform metadata; tenant-specific titles and favicons are set in
// src/app/t/[slug]/layout.tsx and src/app/join/[slug]/page.tsx.
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { template: "%s · ResearchHub", default: "ResearchHub" },
    description: "Research management for labs and departments",
    icons: {
      apple: "/icons/apple-touch-icon.png",
    },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading request headers forces dynamic rendering per request (needed for
  // the per-request CSP nonce and resolving the active tenant accent colour).
  await headers();
  const [pathTenant, settings, theme] = await Promise.all([
    getTenantFromPath(),
    getPlatformSettingsCached(),
    getTheme(),
  ]);
  const primary = !pathTenant && !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;
  const accent = pathTenant?.accentColor ?? primary?.accentColor ?? "indigo";
  return (
    // accent-* MUST live on <html> so dark mode color-mix() rules pick it up.
    <html lang="en" className={`accent-${accent} ${themeClass(theme)} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
