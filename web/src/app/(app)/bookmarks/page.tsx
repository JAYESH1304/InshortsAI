import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { NewsCard } from "@/components/feed/news-card";
import { requireOnboardedUser } from "@/lib/auth/dal";
import { getBookmarkedPosts } from "@/lib/feed/queries";

export const metadata: Metadata = { title: "Saved · InshortsAI" };

export default async function BookmarksPage() {
  await requireOnboardedUser("/bookmarks");
  const posts = await getBookmarkedPosts();

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Saved</h1>
      {posts.length === 0 ? (
        <EmptyState title="Nothing saved yet">
          Tap the bookmark icon on any story to keep it here.{" "}
          <Link href="/" className="font-medium text-zinc-900 underline dark:text-zinc-100">
            Browse the feed
          </Link>
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-5" aria-label="Saved stories">
          {posts.map((post) => (
            <li key={post.id}>
              <NewsCard post={post} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
