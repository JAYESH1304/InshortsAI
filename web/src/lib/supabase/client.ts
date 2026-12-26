// Supabase client for Client Components (runs in the browser).
// Uses only the publishable key; every query is subject to RLS as the signed-in user.
import { createBrowserClient } from "@supabase/ssr";

import type { Database } from "@/types/database";

import { getSupabaseEnv } from "./env";

export function createClient() {
  const { url, key } = getSupabaseEnv();
  return createBrowserClient<Database>(url, key);
}
