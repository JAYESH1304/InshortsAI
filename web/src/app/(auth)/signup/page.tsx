import type { Metadata } from "next";
import Link from "next/link";

import { safeNextPath } from "@/lib/auth/paths";

import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create account · InshortsAI" };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : undefined, "/");
  const loginHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Short, source-backed AI news in about five minutes a day.
        </p>
      </div>
      <SignupForm next={next} />
      <p className="text-center text-sm text-zinc-500">
        Already have an account?{" "}
        <Link href={loginHref} className="font-medium text-zinc-900 underline dark:text-zinc-100">
          Log in
        </Link>
      </p>
    </div>
  );
}
