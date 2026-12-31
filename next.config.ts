import type { NextConfig } from "next";

// Security headers sent with EVERY response (pages, API routes and files).
// The Content-Security-Policy is set per request in src/proxy.ts instead,
// because it contains a fresh random nonce each time.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" }, // never guess a file's type
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, // don't leak full URLs to other sites
  { key: "X-Frame-Options", value: "DENY" }, // no other site may show us in a frame (clickjacking)
  // The app needs none of these browser features, so switch them off
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  // HTTPS only, for 2 years. Production only: localhost has no HTTPS.
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  // Don't advertise "X-Powered-By: Next.js"
  poweredByHeader: false,
  async headers() {
    // Pages that show secrets (email links, reset links, two-step setup and
    // recovery codes): never cache them, and never send their address (which
    // holds the token) to another site as a "Referer".
    const secretPage = [
      { key: "Cache-Control", value: "no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ];
    return [
      { source: "/:path*", headers: securityHeaders },
      ...["/verify-email/:token", "/reset-password/:token", "/account/two-step", "/login/two-step", "/unsubscribe/:token"].map((source) => ({
        source,
        headers: secretPage,
      })),
    ];
  },
  // Cache Components is OFF on purpose: every logged-in page runs fresh
  // on each request, which keeps auth code simple and predictable.
  cacheComponents: false,
  serverExternalPackages: ["pdfjs-dist"],
  experimental: {
    // Manuscript PDFs can be up to 20 MB. Server Actions accept only 1 MB by
    // default, and the proxy (src/proxy.ts) buffers request bodies up to 10 MB,
    // so both limits are raised (a little above 20 MB, for the form's other fields).
    serverActions: { bodySizeLimit: "21mb" },
    proxyClientMaxBodySize: "21mb",
  },
  // Move the little "N" dev badge away from the sidebar's Log out button
  devIndicators: { position: "bottom-right" },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
