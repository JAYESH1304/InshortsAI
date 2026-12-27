import type { Metadata } from "next";

import { requireUser } from "@/lib/auth/dal";

import { UpdatePasswordForm } from "./update-password-form";

export const metadata: Metadata = { title: "Choose a new password · InshortsAI" };

// Reached from Settings, or from a password-reset email (the link signs the
// user in first via /auth/confirm).
export default async function UpdatePasswordPage() {
  await requireUser("/update-password");

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="mt-1 text-sm text-zinc-500">You&apos;ll stay logged in on this device.</p>
      </div>
      <UpdatePasswordForm />
    </div>
  );
}
