/**
 * Absolute base URL of the app, used for the links in auth emails. Server only.
 * On Vercel it falls back to the project's production domain, so a missing
 * setting never puts localhost in an email.
 */
export function getSiteUrl(env: Record<string, string | undefined> = process.env): string {
  const vercelDomain = env.VERCEL_PROJECT_PRODUCTION_URL;
  const url =
    env.NEXT_PUBLIC_SITE_URL || (vercelDomain ? `https://${vercelDomain}` : "http://localhost:3000");
  return url.replace(/\/+$/, "");
}
