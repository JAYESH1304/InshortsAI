import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { emailAuthEnabled } from "@/lib/auth/email-auth";

import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset password · InshortsAI" };

export default function ForgotPasswordPage() {
  // Needs email; see lib/auth/email-auth.ts.
  if (!emailAuthEnabled) notFound();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Enter your email and we&apos;ll send you a link to choose a new password.
        </p>
      </div>
      <ForgotPasswordForm />
      <p className="text-center text-sm text-zinc-500">
        <Link href="/login" className="font-medium text-zinc-900 underline dark:text-zinc-100">
          Back to log in
        </Link>
      </p>
    </div>
  );
}
