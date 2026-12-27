import type { Metadata } from "next";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { emailAuthEnabled } from "@/lib/auth/email-auth";
import { safeNextPath } from "@/lib/auth/paths";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · InshortsAI" };

// Fixed notices only: never echo arbitrary query text into the page.
const NOTICES: Record<string, string> = {
  "signed-out": "You've been logged out.",
  "password-updated": "Your password has been updated. Log in with your new password.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : undefined;
  const next = safeNextPath(rawNext, "/");
  const notice = typeof params.notice === "string" ? NOTICES[params.notice] : undefined;
  const signupHref = next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Log in</h1>
        <p className="mt-1 text-sm text-zinc-500">
          {next.startsWith("/p/")
            ? "Log in to read the post that was shared with you."
            : "Your daily AI briefing is waiting."}
        </p>
      </div>
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      <LoginForm next={next} canResetPassword={emailAuthEnabled} />
      <p className="text-center text-sm text-zinc-500">
        New to InshortsAI?{" "}
        <Link href={signupHref} className="font-medium text-zinc-900 underline dark:text-zinc-100">
          Create an account
        </Link>
      </p>
    </div>
  );
}
