import path from "node:path";

import type { NextConfig } from "next";

import { deployEnvProblems } from "./src/lib/deploy-env";

// The repo root has its own package.json (Supabase CLI tooling), so this is a
// small monorepo: tell Next.js where the workspace root is.
const workspaceRoot = path.resolve(__dirname, "..");

const envProblems = deployEnvProblems(process.env);
if (envProblems.length > 0) {
  throw new Error(`Environment variables need fixing:\n- ${envProblems.join("\n- ")}`);
}

const isDev = process.env.NODE_ENV === "development";

// Inline scripts are allowed because Next.js streams its page data in them and the
// alternative (a nonce per request) would stop static shells from being cached.
// Everything else is limited to this site, except images, which come from publishers.
// The browser never calls Supabase directly. If that changes, add its URL to connect-src.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Private pilot: keep every page out of search results. (robots.txt would only
  // stop crawling, and could also break link previews in chat apps.)
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  outputFileTracingRoot: workspaceRoot,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: workspaceRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
