import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { InterestPicker } from "@/components/interest-picker";
import { getProfile, requireUser } from "@/lib/auth/dal";
import { safeNextPath } from "@/lib/auth/paths";
import { getCategories, getMyInterestIds } from "@/lib/data/interests";

import { saveInterests } from "../actions";

export const metadata: Metadata = { title: "Choose your interests · InshortsAI" };

export default async function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
  const user = await requireUser("/onboarding");
  const params = await searchParams;

  // Where to go afterwards: explicit ?next, else the page they were trying to
  // reach when they signed up (e.g. a shared post), else home.
  const metadataReturn = user.user_metadata?.return_to;
  const next = safeNextPath(
    typeof params.next === "string"
      ? params.next
      : typeof metadataReturn === "string"
        ? metadataReturn
        : undefined,
    "/",
  );

  const profile = await getProfile(user.id);
  if (profile.onboarding_completed_at) redirect(next);

  const [categories, selectedIds] = await Promise.all([getCategories(), getMyInterestIds()]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">What do you want to follow?</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Most of your feed will come from these topics, with a few stories from other areas so
          you don&apos;t miss anything big. You can change this any time.
        </p>
      </div>
      <InterestPicker
        categories={categories}
        selectedIds={selectedIds}
        action={saveInterests}
        submitLabel="Continue"
        hidden={{ mode: "onboarding", next }}
      />
    </div>
  );
}
