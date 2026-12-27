import type { Metadata } from "next";
import Link from "next/link";

import { AdminNav, AdminTitle, Badge } from "@/components/admin/admin-nav";
import { DateTime } from "@/components/admin/date-time";
import { EmptyState } from "@/components/empty-state";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button-styles";
import { ADMIN_POSTS_PAGE_SIZE, getAdminPosts, getReviewCounts, type AdminPostFilter } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/dal";

import { setPostStatus } from "./actions";
import { StatusToggle } from "./status-toggle";

export const metadata: Metadata = { title: "Posts · InshortsAI", robots: { index: false } };

const FILTERS: { key: AdminPostFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "published", label: "Published" },
  { key: "unpublished", label: "Unpublished" },
];

function href(filter: AdminPostFilter, page: number) {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("status", filter);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/admin/posts?${qs}` : "/admin/posts";
}

export default async function AdminPostsPage({ searchParams }: PageProps<"/admin/posts">) {
  await requireAdmin("/admin/posts");
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

  const filter = FILTERS.find((f) => f.key === one(params.status))?.key ?? "all";
  const pageParam = Number(one(params.page) ?? "1");
  const page = Number.isInteger(pageParam) && pageParam >= 1 && pageParam <= 10_000 ? pageParam : 1;

  const [{ posts, total }, counts] = await Promise.all([getAdminPosts(filter, page), getReviewCounts()]);
  const pages = Math.max(1, Math.ceil(total / ADMIN_POSTS_PAGE_SIZE));

  return (
    <div>
      <AdminNav current="posts" pendingCount={counts.pending_review} />
      <AdminTitle title="Posts">Edit live posts, or unpublish them to remove them from every feed.</AdminTitle>

      {one(params.notice) === "updated" ? (
        <div className="mb-5">
          <Alert tone="success">Post updated.</Alert>
        </div>
      ) : null}

      <nav aria-label="Post status" className="mb-5 flex gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={href(f.key, 1)}
            aria-current={f.key === filter ? "page" : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${
              f.key === filter
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                : "border-zinc-200 text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-400"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {posts.length === 0 ? (
        <EmptyState title="No posts here">Approved stories and sample posts appear in this list.</EmptyState>
      ) : (
        <ul aria-label="Posts" className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {posts.map((p) => {
            const primary = p.post_categories.find((pc) => pc.is_primary)?.category?.name;
            const published = p.status === "published";
            return (
              <li key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                    <Badge tone={published ? "good" : "neutral"}>{published ? "Published" : "Unpublished"}</Badge>
                    {primary ? <span>{primary}</span> : null}
                    <DateTime iso={p.published_at} />
                    <span>Importance {p.importance_score}</span>
                    <span>{p.editorial_draft_id ? "Reviewed draft" : "Manual post"}</span>
                    {p.cluster?.has_new_sources ? <Badge tone="info">New sources</Badge> : null}
                  </div>
                  <p className="mt-1 font-medium leading-snug">
                    {published ? (
                      <Link href={`/p/${p.id}`} className="hover:underline">
                        {p.headline}
                      </Link>
                    ) : (
                      p.headline
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-start gap-2">
                  <Link
                    href={`/admin/posts/${p.id}/edit`}
                    aria-label={`Edit: ${p.headline}`}
                    className={`${buttonClasses.base} ${buttonClasses.secondary}`}
                  >
                    Edit
                  </Link>
                  <StatusToggle
                    action={setPostStatus.bind(null, p.id, published ? "unpublished" : "published")}
                    published={published}
                    headline={p.headline}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 ? (
        <nav aria-label="Pages" className="mt-5 flex items-center justify-between text-sm">
          {page > 1 ? (
            <Link href={href(filter, page - 1)} className="font-medium hover:underline">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-zinc-500">
            Page {Math.min(page, pages)} of {pages}
          </span>
          {page < pages ? (
            <Link href={href(filter, page + 1)} className="font-medium hover:underline">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
