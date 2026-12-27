import type { Metadata } from "next";

import { AdminNav, AdminTitle } from "@/components/admin/admin-nav";
import { getReviewCounts } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/dal";
import { getCategories } from "@/lib/data/interests";

import { NewPostForm } from "./new-post-form";

export const metadata: Metadata = { title: "New sample post · InshortsAI", robots: { index: false } };

// Admin-only: publish a hand-written post (sample content before the pipeline
// exists). Real posts come from approved drafts in the review queue.
export default async function NewPostPage() {
  await requireAdmin("/admin/posts/new");
  const [categories, counts] = await Promise.all([getCategories(), getReviewCounts()]);

  return (
    <div className="max-w-2xl">
      <AdminNav current="new" pendingCount={counts.pending_review} />
      <AdminTitle title="New sample post">Publishes immediately to every user&apos;s feed, without review.</AdminTitle>
      <NewPostForm categories={categories.map((c) => ({ slug: c.slug, name: c.name }))} />
    </div>
  );
}
