import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminNav, AdminTitle, Badge } from "@/components/admin/admin-nav";
import { DateTime } from "@/components/admin/date-time";
import { getPostForEdit, getReviewCounts } from "@/lib/admin/queries";
import { displayUrl, safeHttpUrl } from "@/lib/admin/review";
import { requireAdmin } from "@/lib/auth/dal";
import { getCategories } from "@/lib/data/interests";
import { isUuid } from "@/lib/feed/cursor";

import { dismissNewSources, setPostStatus, updatePost } from "../../actions";
import { StatusToggle } from "../../status-toggle";
import { DismissNewSources } from "./dismiss-new-sources";
import { EditPostForm } from "./edit-post-form";

export const metadata: Metadata = { title: "Edit post · InshortsAI", robots: { index: false } };

export default async function EditPostPage({ params }: PageProps<"/admin/posts/[id]/edit">) {
  const { id } = await params;
  await requireAdmin(`/admin/posts/${id}/edit`);
  if (!isUuid(id)) notFound();

  const [post, categories, counts] = await Promise.all([getPostForEdit(id), getCategories(), getReviewCounts()]);
  if (!post) notFound();

  const sorted = [...post.post_categories].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  const slugs = sorted.map((pc) => pc.category?.slug).filter((s): s is string => !!s);
  const sources = [...post.post_sources].sort((a, b) => a.position - b.position);
  const published = post.status === "published";

  // Articles on this story that are not among the post's sources: joined after the
  // draft was generated (or weren't sent to the model).
  const sourced = new Set(post.post_sources.map((s) => s.article_id).filter(Boolean));
  const otherCoverage = (post.cluster?.cluster_articles ?? [])
    .filter((ca) => ca.article && !sourced.has(ca.article.id))
    .sort((a, b) => b.added_at.localeCompare(a.added_at))
    .map((ca) => ca.article!);

  return (
    <div className="max-w-2xl">
      <AdminNav current="posts" pendingCount={counts.pending_review} />
      <Link href="/admin/posts" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
        ← Posts
      </Link>
      <div className="mt-3 flex items-start justify-between gap-4">
        <AdminTitle title="Edit post">
          <span className="inline-flex flex-wrap items-center gap-2">
            <Badge tone={published ? "good" : "neutral"}>{published ? "Published" : "Unpublished"}</Badge>
            <span>
              Published <DateTime iso={post.published_at} />
            </span>
            {post.editorial_draft_id ? (
              <Link href={`/admin/review/${post.editorial_draft_id}`} className="underline">
                Original draft and sources
              </Link>
            ) : (
              <span>Manual post</span>
            )}
          </span>
        </AdminTitle>
        <StatusToggle
          action={setPostStatus.bind(null, post.id, published ? "unpublished" : "published")}
          published={published}
          headline={post.headline}
        />
      </div>

      {post.cluster && (post.cluster.has_new_sources || otherCoverage.length > 0) ? (
        <section
          aria-labelledby="new-sources-heading"
          className="mb-6 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100"
        >
          <h2 id="new-sources-heading" className="font-semibold">
            {post.cluster.has_new_sources ? "New articles on this story" : "Other articles on this story"}
          </h2>
          <p className="mt-1">
            {otherCoverage.length === 0
              ? "New articles joined this story after it was published."
              : `${otherCoverage.length} ${otherCoverage.length === 1 ? "article covers" : "articles cover"} this story but ${
                  otherCoverage.length === 1 ? "isn't a source" : "aren't sources"
                } of the post. If they change the facts, update the post below.`}
          </p>
          {otherCoverage.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-1">
              {otherCoverage.map((a) => {
                const href = safeHttpUrl(a.url);
                return (
                  <li key={a.id}>
                    <span className="font-medium">{a.source?.name ?? "Unknown source"}:</span>{" "}
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline">
                        {a.title}
                      </a>
                    ) : (
                      a.title
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {post.cluster.has_new_sources ? <DismissNewSources action={dismissNewSources.bind(null, post.cluster.id)} /> : null}
        </section>
      ) : null}

      <EditPostForm
        action={updatePost.bind(null, post.id)}
        categories={categories.map((c) => ({ slug: c.slug, name: c.name }))}
        current={{
          headline: post.headline,
          summary: post.summary,
          expandedSummary: post.expanded_summary ?? "",
          imageUrl: post.image_url ?? "",
          tags: post.tags.join(", "),
          importance: String(post.importance_score),
          primaryCategory: slugs[0] ?? "",
          otherCategories: slugs.slice(1).join(","),
        }}
      />

      <section aria-labelledby="post-sources-heading" className="mt-8">
        <h2 id="post-sources-heading" className="text-sm font-semibold">
          Sources
        </h2>
        <p className="mt-1 text-sm text-zinc-500">Sources are provenance from the reviewed articles and can&apos;t be edited here.</p>
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {sources.map((s) => {
            const href = safeHttpUrl(s.url);
            return (
              <li key={s.url} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <span className="font-medium">{s.source_name}</span>
                {s.title ? <span className="text-zinc-600 dark:text-zinc-400"> · {s.title}</span> : null}
                <br />
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-zinc-500 underline">
                    {displayUrl(s.url)}
                  </a>
                ) : (
                  <span className="break-all text-zinc-500">{displayUrl(s.url)}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
