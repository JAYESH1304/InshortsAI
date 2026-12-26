// Inshorts-style news card. No "use client": it renders on the server for the
// first page and on the client for "Load more". Interactive parts are small
// client components.
import Link from "next/link";

import type { FeedItem } from "@/lib/feed/types";

import { BookmarkButton } from "./bookmark-button";
import { CardImage } from "./card-image";
import { RelativeTime } from "./relative-time";
import { ShareButton } from "./share-button";

export function NewsCard({ post, priority = false }: { post: FeedItem; priority?: boolean }) {
  const primary = post.primaryCategory;
  const [firstSource, ...otherSources] = post.sources;

  return (
    <article
      aria-labelledby={`h-${post.id}`}
      className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-700"
    >
      <CardImage
        src={post.imageUrl}
        alt=""
        categorySlug={primary?.slug}
        categoryName={primary?.name}
        priority={priority}
      />

      <div className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          {primary ? (
            <span className="font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
              {primary.name}
            </span>
          ) : null}
          {primary ? <span aria-hidden>·</span> : null}
          <RelativeTime iso={post.publishedAt} />
        </div>

        <h2 id={`h-${post.id}`} className="text-lg font-semibold leading-snug tracking-tight">
          {/* The ::after overlay makes the whole card open the post; buttons sit above it (z-10). */}
          <Link href={`/p/${post.id}`} className="after:absolute after:inset-0 focus-visible:outline-none">
            {post.headline}
          </Link>
        </h2>

        <p className="text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300">{post.summary}</p>

        {post.tags.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
            {post.tags.slice(0, 4).map((tag) => (
              <li key={tag} className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
                {tag}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-3 dark:border-zinc-900">
          {firstSource ? (
            <p className="min-w-0 truncate text-sm text-zinc-500">
              <span className="sr-only">Source: </span>
              <a
                href={firstSource.url}
                target="_blank"
                rel="noopener noreferrer"
                className="relative z-10 font-medium text-zinc-700 underline-offset-2 hover:underline dark:text-zinc-300"
              >
                {firstSource.name}
              </a>
              {otherSources.length > 0 ? ` +${otherSources.length} more` : null}
            </p>
          ) : (
            <span />
          )}
          <div className="flex shrink-0 items-center">
            <ShareButton postId={post.id} headline={post.headline} />
            <BookmarkButton postId={post.id} initial={post.isBookmarked} />
          </div>
        </div>
      </div>
    </article>
  );
}
