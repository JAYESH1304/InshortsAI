// Route access rules shared by the proxy, pages and server actions.
// Pure functions only (no Next.js or Supabase imports) so they are easy to test.

/** Pages only logged-out visitors need. Signed-in users are sent home. */
export const GUEST_ONLY_PATHS = ["/login", "/signup", "/forgot-password"] as const;

/** Reachable without a session. Everything else requires login. */
export const PUBLIC_PATHS = [
  ...GUEST_ONLY_PATHS,
  "/auth/confirm",
  "/auth/error",
  "/api/health",
] as const;

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const isPublicPath = (pathname: string) => matches(pathname, PUBLIC_PATHS);
export const isGuestOnlyPath = (pathname: string) => matches(pathname, GUEST_ONLY_PATHS);

const BASE = "http://internal.invalid";

/**
 * Returns `next` only if it is a same-site path (prevents open redirects such
 * as ?next=https://evil.com or ?next=//evil.com). Never returns an auth page.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/")) return fallback;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;
  if (isGuestOnlyPath(url.pathname) || url.pathname.startsWith("/auth/")) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** /login URL that returns the user to `next` after signing in. */
export function loginPath(next?: string | null): string {
  const target = safeNextPath(next, "/");
  return target === "/" ? "/login" : `/login?next=${encodeURIComponent(target)}`;
}
