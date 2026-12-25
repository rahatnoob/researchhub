// The web app manifest (/manifest.webmanifest): lets phones and desktops
// "install" ResearchHub with its own icon and window. Uses the lab name
// from the admin settings.
import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { getSettings } from "@/lib/settings";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  // Made per request (reading headers does that), never at build time: a
  // build must not read a database (it would read the live one on Vercel)
  await headers();
  const settings = await getSettings();
  return {
    name: settings.labName,
    short_name: settings.labName.slice(0, 12),
    description: settings.labDescription || "Research management for the lab",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#4f46e5",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
