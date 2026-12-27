import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";

import { AdminNav, AdminTitle, Badge } from "@/components/admin/admin-nav";
import { EmptyState } from "@/components/empty-state";
import { RelativeTime } from "@/components/feed/relative-time";
import { Alert } from "@/components/ui/alert";
import {
  getFailedGenerations,
  getPossibleDuplicateClusterIds,
  getReviewCounts,
  getReviewQueue,
  REVIEW_QUEUE_LIMIT,
  type ReviewStatus,
} from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/dal";
import { isUuid } from "@/lib/feed/cursor";

export const metadata: Metadata = { title: "Review queue · InshortsAI", robots: { index: false } };

type Tab = ReviewStatus | "failed";

const TABS: { key: Tab; param: string; label: string }[] = [
  { key: "pending_review", param: "pending", label: "Pending" },
  { key: "approved", param: "approved", label: "Approved" },
  { key: "rejected", param: "rejected", label: "Rejected" },
  { key: "failed", param: "failed", label: "Failed" },
];

export default async function ReviewQueuePage({ searchParams }: PageProps<"/admin/review">) {
  await requireAdmin("/admin/review");
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

  const tab = TABS.find((t) => t.param === one(params.status)) ?? TABS[0];
  const notice = one(params.notice);
  const postId = one(params.post);

  const counts = await getReviewCounts();
  if (tab.key === "failed") {
    const failed = await getFailedGenerations();
    return (
      <QueueShell counts={counts} tab={tab.key}>
        <FailedList items={failed} />
      </QueueShell>
    );
  }
  const drafts = await getReviewQueue(tab.key);
  const duplicates = await getPossibleDuplicateClusterIds(
    drafts.map((d) => d.cluster?.id).filter((id): id is string => !!id),
  );

  return (
    <QueueShell counts={counts} tab={tab.key} notice={notice} postId={postId}>
      {drafts.length === 0 ? (
        <EmptyState title={tab.key === "pending_review" ? "Nothing to review" : `No ${tab.label.toLowerCase()} stories yet`}>
          {tab.key === "pending_review"
            ? "New drafts appear here after the generation job runs."
            : "Reviewed stories will be listed here."}
        </EmptyState>
      ) : (
        <ul aria-label={`${tab.label} stories`} className="flex flex-col gap-3">
          {drafts.map((d) => {
            const sourceCount = d.cluster?.cluster_articles?.[0]?.count ?? 0;
            return (
              <li key={d.id}>
                <article className="relative rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                    <Badge tone={importanceTone(d.importance_score)}>Importance {d.importance_score ?? "–"}</Badge>
                    <Badge>
                      {sourceCount} {sourceCount === 1 ? "source" : "sources"}
                    </Badge>
                    {d.cluster?.has_new_sources ? <Badge tone="info">New sources since generation</Badge> : null}
                    {d.cluster && duplicates.has(d.cluster.id) ? <Badge tone="warn">Possible duplicate</Badge> : null}
                    <span>
                      Generated <RelativeTime iso={d.generated_at} />
                    </span>
                    {d.reviewed_at ? (
                      <span>
                        · Reviewed <RelativeTime iso={d.reviewed_at} />
                      </span>
                    ) : null}
                  </div>
                  <h2 className="mt-2 font-semibold leading-snug">
                    <Link href={`/admin/review/${d.id}`} className="after:absolute after:inset-0">
                      {d.headline}
                    </Link>
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">{d.summary}</p>
                  {d.reviewer_notes ? (
                    <p className="mt-2 text-sm text-zinc-500">
                      <span className="font-medium">Notes:</span> {d.reviewer_notes}
                    </p>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ul>
      )}
      {drafts.length === REVIEW_QUEUE_LIMIT ? (
        <p className="mt-4 text-sm text-zinc-500">Showing the first {REVIEW_QUEUE_LIMIT}.</p>
      ) : null}
    </QueueShell>
  );
}

function QueueShell({
  counts,
  tab,
  notice,
  postId,
  children,
}: {
  counts: Record<Tab, number>;
  tab: Tab;
  notice?: string;
  postId?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <AdminNav current="review" pendingCount={counts.pending_review} />
      <AdminTitle title="Review queue">
        Generated stories wait here until you approve or reject them. Nothing is published automatically.
      </AdminTitle>

      {notice === "approved" ? (
        <div className="mb-5">
          <Alert tone="success">
            Published.{" "}
            {postId && isUuid(postId) ? (
              <Link href={`/p/${postId}`} className="font-medium underline">
                View the post
              </Link>
            ) : null}
          </Alert>
        </div>
      ) : notice === "rejected" ? (
        <div className="mb-5">
          <Alert tone="info">Rejected. The story will not appear in the feed.</Alert>
        </div>
      ) : null}

      <nav aria-label="Review status" className="-mx-5 mb-5 flex gap-2 overflow-x-auto px-5">
        {TABS.map((t) => {
          const active = t.key === tab;
          if (t.key === "failed" && counts.failed === 0 && !active) return null;
          return (
            <Link
              key={t.key}
              href={t.param === "pending" ? "/admin/review" : `/admin/review?status=${t.param}`}
              aria-current={active ? "page" : undefined}
              className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium ${
                active
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : t.key === "failed"
                    ? "border-red-200 text-red-700 hover:border-red-400 dark:border-red-900 dark:text-red-400"
                    : "border-zinc-200 text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-400"
              }`}
            >
              {t.label} <span className="tabular-nums opacity-70">{counts[t.key]}</span>
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}

function FailedList({ items }: { items: Awaited<ReturnType<typeof getFailedGenerations>> }) {
  if (items.length === 0) {
    return <EmptyState title="No failed generations">Stories whose draft couldn&apos;t be generated appear here.</EmptyState>;
  }
  return (
    <>
      <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
        These stories have no draft because generation failed. The next{" "}
        <code className="text-xs">inshortsai generate</code> run retries them automatically, up to its failure limit; to
        retry one now, run <code className="text-xs">inshortsai generate -c &lt;story id&gt;</code>.
      </p>
      <ul aria-label="Failed stories" className="flex flex-col gap-3">
        {items.map((f) => (
          <li key={f.clusterId}>
            <article className="relative rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                <Badge tone="bad">
                  {f.attempts} failed {f.attempts === 1 ? "attempt" : "attempts"}
                </Badge>
                <Badge>
                  {f.articleCount} {f.articleCount === 1 ? "source" : "sources"}
                </Badge>
                {f.latest ? (
                  <span>
                    Last tried <RelativeTime iso={f.latest.generated_at} />
                  </span>
                ) : null}
              </div>
              <h2 className="mt-2 font-semibold leading-snug">
                {f.latest ? (
                  <Link href={`/admin/review/${f.latest.id}`} className="after:absolute after:inset-0">
                    {f.title}
                  </Link>
                ) : (
                  f.title
                )}
              </h2>
              {f.latest?.generation_error ? (
                <p className="mt-1 line-clamp-2 text-sm text-red-700 dark:text-red-400">{f.latest.generation_error}</p>
              ) : null}
              <p className="mt-1 break-all text-xs text-zinc-500">Story id: {f.clusterId}</p>
            </article>
          </li>
        ))}
      </ul>
    </>
  );
}

function importanceTone(score: number | null) {
  if (score === null) return "neutral" as const;
  if (score >= 8) return "bad" as const;
  if (score >= 6) return "warn" as const;
  return "neutral" as const;
}
