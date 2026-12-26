// Data access layer for auth. This is the authoritative check: every protected
// page and server action calls one of these. The proxy only does optimistic redirects.
import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

import { loginPath } from "./paths";

/** The verified current user (checked with the Supabase Auth server), or null. */
export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

export const getProfile = cache(async (userId: string) => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, role, onboarding_completed_at")
    .eq("id", userId)
    .single();
  if (error) throw new Error(`Could not load profile: ${error.message}`);
  return data;
});

/** Signed-in user, or redirect to login (returning to `currentPath` afterwards). */
export async function requireUser(currentPath: string) {
  const user = await getCurrentUser();
  if (!user) redirect(loginPath(currentPath));
  return user;
}

/** Signed-in user who has picked interests, or redirect to login / onboarding. */
export async function requireOnboardedUser(currentPath: string) {
  const user = await requireUser(currentPath);
  const profile = await getProfile(user.id);
  if (!profile.onboarding_completed_at) {
    redirect(`/onboarding?next=${encodeURIComponent(currentPath)}`);
  }
  return { user, profile };
}

/**
 * Admin (profiles.role = 'admin'), else a 404 so admin pages aren't advertised.
 * The database enforces the same rule through RLS and is_admin().
 */
export async function requireAdmin(currentPath: string) {
  const result = await requireOnboardedUser(currentPath);
  if (result.profile.role !== "admin") notFound();
  return result;
}

/** For server actions and route handlers: true only for a signed-in admin. */
export async function isCurrentUserAdmin() {
  const user = await getCurrentUser();
  if (!user) return false;
  return (await getProfile(user.id)).role === "admin";
}
