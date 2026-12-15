import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // SEC-03: nonce-based CSP (src/proxy.ts) needs every page rendered per request; Partial Prerendering /
  // Cache Components are incompatible with nonces (Next.js CSP guide), so they are off. All pages here are
  // per-user and authenticated, so static caching was of little use.
  // SEC-03: security headers on every response (CSP itself is set per request with a nonce in src/proxy.ts).
  async headers() {
    const production = process.env.NODE_ENV === "production";
    return [{ source: "/:path*", headers: securityHeaders({ dev: !production, production }) }];
  },
  async rewrites() {
    const apiBase = process.env.API_BASE_URL;
    return apiBase ? [{ source: "/api/:path*", destination: `${apiBase}/:path*` }] : [];
  },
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
