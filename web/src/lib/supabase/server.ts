// Supabase client for Server Components, Server Actions and Route Handlers.
// Create a new client per request (never share one between requests): it carries
// the current user's session from cookies, so RLS applies as that user.
import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";

import type { Database } from "@/types/database";

import { getSupabaseEnv } from "./env";

export async function createClient() {
  const { url, key } = getSupabaseEnv();
  // The Supabase client reads the clock and does network I/O as soon as it is
  // created, so it must only ever run for a real request, never in a prerender.
  await connection();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Called from a Server Component, where cookies are read-only. Safe to
          // ignore: the session-refresh proxy (Job 3) writes refreshed cookies.
        }
      },
    },
  });
}
