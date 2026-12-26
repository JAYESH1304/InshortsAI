// GET /auth/confirm: target of the links in confirmation and password-reset emails.
//
//  ?token_hash=...&type=email|recovery&next=/path  (our email templates; works in any browser)
//  ?code=...&next=/path                            (Supabase default PKCE links; same browser only)
//
// On success the user has a session cookie and goes to `next`.
import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { safeNextPath } from "@/lib/auth/paths";
import { logWarn } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";

const OTP_TYPES: readonly EmailOtpType[] = ["email", "signup", "recovery", "email_change", "invite", "magiclink"];

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const code = params.get("code");
  const next = safeNextPath(params.get("next"), "/");

  const supabase = await createClient();

  if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) redirect(next);
    logWarn("auth_confirm_failed", { method: "token_hash", type, code: error.code });
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) redirect(next);
    logWarn("auth_confirm_failed", { method: "pkce", code: error.code });
  }

  redirect("/auth/error");
}
