"use server";

import { redirect } from "next/navigation";

import { authErrorMessage } from "@/lib/auth/errors";
import { EMAIL_OFF_MESSAGE, emailAuthEnabled } from "@/lib/auth/email-auth";
import { safeNextPath } from "@/lib/auth/paths";
import type { FormState } from "@/lib/forms";
import { logError, logWarn, str, validationError } from "@/lib/server-forms";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { emailOnlySchema, loginSchema, signupSchema } from "@/lib/validation/auth";

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = str(formData, "email");
  const parsed = loginSchema.safeParse({ email, password: str(formData, "password") });
  if (!parsed.success) return validationError(parsed.error, { email });

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    // Wrong password / unconfirmed email are normal user errors, not incidents.
    if (error.code !== "invalid_credentials" && error.code !== "email_not_confirmed") {
      logError("login_failed", { code: error.code, status: error.status });
    }
    return {
      status: "error",
      // With emails off there is no link to wait for: an admin confirms the account.
      message:
        error.code === "email_not_confirmed" && !emailAuthEnabled
          ? "This account isn't activated yet. Ask the InshortsAI team to activate it."
          : authErrorMessage(error),
      values: { email },
      flags: error.code === "email_not_confirmed" ? { needsConfirmation: true } : undefined,
    };
  }

  // Pages decide whether onboarding is still needed (requireOnboardedUser).
  redirect(safeNextPath(str(formData, "next"), "/"));
}

export async function signup(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { displayName: str(formData, "displayName"), email: str(formData, "email") };
  const parsed = signupSchema.safeParse({ ...values, password: str(formData, "password") });
  if (!parsed.success) return validationError(parsed.error, values);

  // Where to go after onboarding (e.g. a shared post). Kept in signup metadata
  // because it must survive the round trip through the confirmation email.
  const returnTo = safeNextPath(str(formData, "next"), "/");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName, return_to: returnTo },
      emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=/onboarding`,
    },
  });

  if (error) {
    logError("signup_failed", { code: error.code, status: error.status });
    return { status: "error", message: authErrorMessage(error), values };
  }

  // Email confirmation disabled: the user is signed in straight away.
  if (data.session) redirect(`/onboarding?next=${encodeURIComponent(returnTo)}`);

  // Supabase still wants a confirmation, but this app sends no emails: the two
  // settings disagree (see lib/auth/email-auth.ts).
  if (!emailAuthEnabled) {
    logError("signup_needs_email_but_email_is_off", {});
    return { status: "error", message: EMAIL_OFF_MESSAGE, values };
  }

  // Confirmation required. Supabase deliberately returns the same response
  // whether or not the email is already registered, so we can't leak that either.
  return {
    status: "success",
    message: `We've sent a confirmation link to ${parsed.data.email}. Open it to activate your account.`,
    values: { email: parsed.data.email },
  };
}

export async function resendConfirmation(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!emailAuthEnabled) return { status: "error", message: EMAIL_OFF_MESSAGE };
  const parsed = emailOnlySchema.safeParse({ email: str(formData, "email") });
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: { emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=/onboarding` },
  });
  if (error) {
    const log = error.code?.startsWith("over_") ? logWarn : logError;
    log("resend_confirmation_failed", { code: error.code, status: error.status });
    return { status: "error", message: authErrorMessage(error) };
  }
  return { status: "success", message: "Confirmation email sent. Check your inbox." };
}

export async function requestPasswordReset(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const email = str(formData, "email");
  if (!emailAuthEnabled) return { status: "error", message: EMAIL_OFF_MESSAGE, values: { email } };
  const parsed = emailOnlySchema.safeParse({ email });
  if (!parsed.success) return validationError(parsed.error, { email });

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${getSiteUrl()}/auth/confirm?next=/update-password`,
  });

  // Rate limits are worth reporting; anything else gets the same neutral reply
  // so the form never reveals which emails have accounts.
  if (error?.code?.startsWith("over_")) {
    return { status: "error", message: authErrorMessage(error), values: { email } };
  }
  if (error) logError("password_reset_request_failed", { code: error.code, status: error.status });

  return {
    status: "success",
    message: "If an account exists for that email, we've sent a link to reset your password.",
    values: { email },
  };
}
