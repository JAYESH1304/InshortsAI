import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/brand";
import { buttonClasses } from "@/components/ui/button-styles";
import { emailAuthEnabled } from "@/lib/auth/email-auth";

export const metadata: Metadata = { title: "Link expired · InshortsAI" };

export default function AuthErrorPage() {
  return (
    <div className="flex flex-1 flex-col items-center px-5 py-10 sm:justify-center sm:py-16">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand href="/login" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">This link didn&apos;t work</h1>
          <p className="mt-2 text-sm leading-6 text-zinc-500">
            Email links can only be used once and expire after an hour. If you were resetting
            your password, request a new link. If you were confirming your account, try logging
            in. You can resend the confirmation email from there.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Link href="/login" className={`${buttonClasses.base} ${buttonClasses.primary}`}>
            Go to log in
          </Link>
          {emailAuthEnabled ? (
            <Link href="/forgot-password" className={`${buttonClasses.base} ${buttonClasses.secondary}`}>
              Request a new reset link
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
