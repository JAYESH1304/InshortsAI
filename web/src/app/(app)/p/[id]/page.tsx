import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BookmarkButton } from "@/components/feed/bookmark-button";
import { CardImage } from "@/components/feed/card-image";
import { MarkSeen } from "@/components/feed/mark-seen";
import { RelativeTime } from "@/components/feed/relative-time";
import { ShareButton } from "@/components/feed/share-button";
import { requireOnboardedUser } from "@/lib/auth/dal";
import { getPost } from "@/lib/feed/queries";

// Static title: post content needs login, so link previews can't show it anyway.
export const metadata: Metadata = { title: "InshortsAI" };

export default async function PostPage({ params }: PageProps<"/p/[id]">) {
  const { id } = await params;
  await requireOnboardedUser(`/p/${id}`);

  const post = await getPost(id);
  if (!post) notFound();

  const primary = post.primaryCategory;

  return (
    <article className="flex flex-col gap-5">
      <MarkSeen postId={post.id} />
      <Link href="/" className="w-fit text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
        ← Back to feed
      </Link>

      <div className="overflow-hidden rounded-2xl border border-zinc-200 dark:border-zinc-800">
        <CardImage src={post.imageUrl} alt="" categorySlug={primary?.slug} categoryName={primary?.name} priority />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {post.categories.map((c, i) => (
            <span key={c.slug} className={i === 0 ? "font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300" : ""}>
              {i > 0 ? "· " : ""}
              {c.name}
            </span>
          ))}
          <span aria-hidden>·</span>
          <RelativeTime iso={post.publishedAt} />
        </div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{post.headline}</h1>
        <div className="flex items-center gap-1">
          <ShareButton postId={post.id} headline={post.headline} />
          <BookmarkButton postId={post.id} initial={post.isBookmarked} />
        </div>
      </div>

      <div className="flex flex-col gap-4 text-base leading-7 text-zinc-800 dark:text-zinc-200">
        <p>{post.summary}</p>
        {post.expandedSummary ? <p>{post.expandedSummary}</p> : null}
      </div>

      {post.tags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {post.tags.map((tag) => (
            <li key={tag} className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}

      <section aria-labelledby="sources-heading" className="flex flex-col gap-3 border-t border-zinc-200 pt-5 dark:border-zinc-800">
        <h2 id="sources-heading" className="text-sm font-semibold">
          Sources
        </h2>
        <ul className="flex flex-col gap-2">
          {post.sources.map((s) => (
            <li key={s.url}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col rounded-xl border border-zinc-200 px-4 py-3 transition hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
              >
                <span className="text-sm font-medium">{s.title ?? s.name}</span>
                <span className="text-xs text-zinc-500">
                  {s.name} · {safeHost(s.url)} ↗
                </span>
              </a>
            </li>
          ))}
        </ul>
        <p className="text-xs text-zinc-500">
          Summaries are written by InshortsAI from these sources and reviewed by an editor. Read the
          originals for full details.
        </p>
      </section>
    </article>
  );
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
