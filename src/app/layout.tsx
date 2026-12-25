import type { Metadata } from "next";
import { headers } from "next/headers";
import { getSettings, logoUrl } from "@/lib/settings";
import { getTheme, themeClass } from "@/lib/theme";
import "./globals.css";

// Every page's <title> becomes "<Page> · <lab name>", e.g. "Projects · ResearchHub".
// Pages only set their own part: export const metadata = { title: "Projects" }
// The lab name, description and logo come from the admin settings.
export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettings(); // shared with the rest of the page (one query)
  const logo = logoUrl(settings);
  return {
    title: { template: `%s · ${settings.labName}`, default: settings.labName },
    description: settings.labDescription ?? "Research management for labs and departments",
    // The uploaded lab logo becomes the favicon; otherwise src/app/icon.svg is used
    icons: {
      ...(logo && { icon: [{ url: logo, type: settings.logoType ?? undefined }] }),
      apple: "/icons/apple-touch-icon.png", // the icon iPhones use for "Add to Home Screen"
    },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading the request headers makes EVERY page render per request.
  // That's needed for the Content Security Policy: each response gets a
  // fresh nonce (see src/proxy.ts), which a pre-built page couldn't have.
  // It also means a settings change shows up everywhere at once.
  await headers();
  const settings = await getSettings();
  const theme = await getTheme(); // a cookie: no database query
  return (
    // accent-* picks the admin's colour preset; "dark"/"theme-system" the colour theme (see globals.css)
    <html lang="en" className={`accent-${settings.accentColor} ${themeClass(theme)} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
