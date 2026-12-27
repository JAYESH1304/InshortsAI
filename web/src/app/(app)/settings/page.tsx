import type { Metadata } from "next";
import Link from "next/link";

import { InterestPicker } from "@/components/interest-picker";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button-styles";
import { requireOnboardedUser } from "@/lib/auth/dal";
import { getCategories, getMyInterestIds } from "@/lib/data/interests";

import { saveInterests, signOut } from "../actions";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Settings · InshortsAI" };

const NOTICES: Record<string, string> = {
  "password-updated": "Your password has been updated.",
};

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const { user, profile } = await requireOnboardedUser("/settings");
  const params = await searchParams;
  const notice = typeof params.notice === "string" ? NOTICES[params.notice] : undefined;
  const [categories, selectedIds] = await Promise.all([getCategories(), getMyInterestIds()]);

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Section title="Profile">
        <ProfileForm email={user.email ?? ""} displayName={profile.display_name ?? ""} />
      </Section>

      <Section title="Interests" description="Pick the topics you want most of your feed to come from.">
        <InterestPicker
          categories={categories}
          selectedIds={selectedIds}
          action={saveInterests}
          submitLabel="Save interests"
          hidden={{ mode: "settings" }}
        />
      </Section>

      {profile.role === "admin" ? (
        <Section title="Admin">
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/review" className={`${buttonClasses.base} ${buttonClasses.primary} w-fit`}>
              Review queue
            </Link>
            <Link href="/admin/posts" className={`${buttonClasses.base} ${buttonClasses.secondary} w-fit`}>
              Manage posts
            </Link>
            <Link href="/admin/posts/new" className={`${buttonClasses.base} ${buttonClasses.secondary} w-fit`}>
              Create a sample post
            </Link>
          </div>
        </Section>
      ) : null}

      <Section title="Account">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Link href="/update-password" className={`${buttonClasses.base} ${buttonClasses.secondary}`}>
            Change password
          </Link>
          <form action={signOut}>
            <button type="submit" className={`${buttonClasses.base} ${buttonClasses.secondary} w-full`}>
              Log out
            </button>
          </form>
        </div>
      </Section>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 border-t border-zinc-200 pt-6 dark:border-zinc-800">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-zinc-500">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
