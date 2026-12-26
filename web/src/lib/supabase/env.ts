// Public Supabase settings. NEXT_PUBLIC_* values must be read with literal
// property access so Next.js can inline them into the browser bundle.

export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key || key === "your-publishable-key") {
    throw new Error(
      "Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and " +
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in web/.env.local (see web/.env.example).",
    );
  }
  return { url, key };
}
