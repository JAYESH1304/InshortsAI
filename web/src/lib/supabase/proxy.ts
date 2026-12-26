// Session handling for src/proxy.ts. It runs on every matched request and:
//  1. Refreshes the Supabase session and writes refreshed cookies to the response.
//  2. Redirects optimistically (cookie/JWT only, no database queries):
//     - logged-out visitors on protected pages go to /login?next=<page>
//     - signed-in users on login/signup pages go home
// Pages still verify the user themselves (see lib/auth/dal.ts); this is not the only gate.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { isGuestOnlyPath, isPublicPath, loginPath } from "@/lib/auth/paths";
import type { Database } from "@/types/database";

import { getSupabaseEnv } from "./env";

export async function updateSession(request: NextRequest) {
  const { url, key } = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // Do not put code between createServerClient and getClaims(): getClaims
  // validates the JWT and triggers the token refresh that keeps users signed in.
  const { data } = await supabase.auth.getClaims();
  const isSignedIn = Boolean(data?.claims?.sub);

  const { pathname, search } = request.nextUrl;

  if (!isSignedIn && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return withCookies(
        NextResponse.json({ error: "Authentication required" }, { status: 401 }),
        response,
      );
    }
    const target = new URL(loginPath(`${pathname}${search}`), request.url);
    return withCookies(NextResponse.redirect(target), response);
  }

  if (isSignedIn && isGuestOnlyPath(pathname)) {
    return withCookies(NextResponse.redirect(new URL("/", request.url)), response);
  }

  return response;
}

// Redirects must carry any refreshed session cookies, or the user is logged out.
function withCookies(target: NextResponse, source: NextResponse): NextResponse {
  source.cookies.getAll().forEach((cookie) => target.cookies.set(cookie));
  source.headers.forEach((value, name) => {
    if (name.toLowerCase() === "cache-control" || name.toLowerCase() === "expires" || name.toLowerCase() === "pragma") {
      target.headers.set(name, value);
    }
  });
  return target;
}
