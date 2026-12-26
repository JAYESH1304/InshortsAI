// Build-time checks of the public settings. Next.js copies NEXT_PUBLIC_* values into
// the browser bundle during `next build`, so mistakes must be caught there.
// Called from next.config.ts; pure, so it is unit-tested.

type Env = Record<string, string | undefined>;

/** True for keys that bypass RLS and must never reach a browser. */
function isSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  // Legacy keys are JWTs with the role in the payload.
  const payload = key.split(".")[1];
  if (!payload) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}

const isHostedUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
};

/** Problems that should stop a build. Never includes the values themselves. */
export function deployEnvProblems(env: Env): string[] {
  const problems: string[] = [];
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const siteUrl = env.NEXT_PUBLIC_SITE_URL ?? "";

  if (isSecretKey(key)) {
    problems.push(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret / service-role key. It would be public. " +
        "Use the publishable key, and rotate the secret one if this was ever deployed.",
    );
  }

  // Local builds may point at localhost; a deployment never should.
  if (env.VERCEL) {
    if (!isHostedUrl(supabaseUrl)) {
      problems.push("NEXT_PUBLIC_SUPABASE_URL must be your hosted project URL (https://<ref>.supabase.co).");
    }
    if (!key || key === "your-publishable-key") {
      problems.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set.");
    }
    if (siteUrl ? !isHostedUrl(siteUrl) : !env.VERCEL_PROJECT_PRODUCTION_URL) {
      problems.push("NEXT_PUBLIC_SITE_URL must be the public https:// address of the app.");
    }
  }
  return problems;
}
