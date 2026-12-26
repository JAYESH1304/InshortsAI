"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth/dal";
import { authErrorMessage } from "@/lib/auth/errors";
import { safeNextPath } from "@/lib/auth/paths";
import type { FormState } from "@/lib/forms";
import { logError, str, validationError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";
import { interestsSchema, profileSchema, updatePasswordSchema } from "@/lib/validation/auth";

const SESSION_EXPIRED: FormState = {
  status: "error",
  message: "Your session has expired. Please log in again.",
};

export async function saveInterests(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return SESSION_EXPIRED;

  const categoryIds = formData.getAll("categoryIds").filter((v): v is string => typeof v === "string");
  const parsed = interestsSchema.safeParse({ categoryIds });
  if (!parsed.success) return validationError(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_interests", {
    p_category_ids: parsed.data.categoryIds,
  });
  if (error) {
    logError("save_interests_failed", { code: error.code, message: error.message });
    return { status: "error", message: "Couldn't save your interests. Please try again." };
  }

  if (str(formData, "mode") === "onboarding") {
    redirect(safeNextPath(str(formData, "next"), "/"));
  }
  refresh();
  return { status: "success", message: "Interests saved." };
}

export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return SESSION_EXPIRED;

  const values = { displayName: str(formData, "displayName") };
  const parsed = profileSchema.safeParse(values);
  if (!parsed.success) return validationError(parsed.error, values);

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("id", user.id);
  if (error) {
    logError("update_profile_failed", { code: error.code, message: error.message });
    return { status: "error", message: "Couldn't save your profile. Please try again.", values };
  }

  refresh();
  return { status: "success", message: "Profile saved.", values: { displayName: parsed.data.displayName } };
}

export async function updatePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return SESSION_EXPIRED;

  const parsed = updatePasswordSchema.safeParse({
    password: str(formData, "password"),
    confirmPassword: str(formData, "confirmPassword"),
  });
  if (!parsed.success) return validationError(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code !== "same_password" && error.code !== "weak_password") {
      logError("update_password_failed", { code: error.code, status: error.status });
    }
    return { status: "error", message: authErrorMessage(error) };
  }

  redirect("/settings?notice=password-updated");
}

export async function signOut() {
  const supabase = await createClient();
  // "local" ends only this device's session; other devices stay signed in.
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login?notice=signed-out");
}
