import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminNav, Badge } from "@/components/admin/admin-nav";
import { DateTime } from "@/components/admin/date-time";
import { Alert } from "@/components/ui/alert";
import { getDraftForReview, getRelatedStories, getReviewCounts, type RelatedStory } from "@/lib/admin/queries";
import {
  countWordsLoose,
  displayUrl,
  parseCitedSources,
  reviewFlags,
  safeHttpUrl,
  splitCategorySuggestions,
  type ArticleFlags,
} from "@/lib/admin/review";
import { requireAdmin } from "@/lib/auth/dal";
import { getCategories } from "@/lib/data/interests";
import { isUuid } from "@/lib/feed/cursor";

import { approveDraft, rejectDraft } from "../actions";
import { ApproveForm } from "./approve-form";
import { RejectForm } from "./reject-form";

export const metadata: Metadata = { title: "Review story · InshortsAI", robots: { index: false } };

export default async function ReviewDraftPage({ params }: PageProps<"/admin/review/[draftId]">) {
  const { draftId } = await params;
  await requireAdmin(`/admin/review/${draftId}`);
  if (!isUuid(draftId)) notFound();

  const [draft, categories, counts] = await Promise.all([getDraftForReview(draftId), getCategories(), getReviewCounts()]);
  if (!draft || !draft.cluster) notFound();
  const related = await getRelatedStories(draft.cluster.id);

  const articles = [...draft.cluster.cluster_articles]
    .filter((ca) => ca.article)
    .sort(
      (a, b) =>
        Number(b.is_primary) - Number(a.is_primary) ||
        (a.article!.published_at ?? "").localeCompare(b.article!.published_at ?? ""),
    )
    .map((ca) => ({ ...ca.article!, isPrimary: ca.is_primary, similarity: ca.similarity }));

  const cited = parseCitedSources(draft.sources);
  const { flags, unmatchedCitations } = reviewFlags(articles, draft.input_article_ids, cited);
  const suggestion = splitCategorySuggestions(
    draft.suggested_categories,
    categories.map((c) => c.slug),
  );
  const categoryName = new Map(categories.map((c) => [c.slug, c.name]));
  const pending = draft.reviewer_status === "pending_review" && draft.generation_status === "completed";

  return (
    <div>
      <AdminNav current="review" pendingCount={counts.pending_review} />
      <Link href="/admin/review" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
        ← Review queue
      </Link>

      <header className="mb-6 mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge reviewerStatus={draft.reviewer_status} generationStatus={draft.generation_status} />
          <Badge>Importance {draft.importance_score ?? "–"}</Badge>
          {draft.cluster.has_new_sources ? <Badge tone="info">New sources since generation</Badge> : null}
          {related.length > 0 ? <Badge tone="warn">Possible duplicate</Badge> : null}
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{draft.cluster.title}</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Generated <DateTime iso={draft.generated_at} /> by <code className="text-xs">{draft.model_name}</code> with
          prompt <code className="text-xs">{draft.prompt_version}</code>
        </p>
      </header>

      {related.length > 0 ? <PossibleDuplicates related={related} pending={pending} /> : null}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* Draft: first on phones, right-hand column (sticky) on desktop. */}
        <section
          aria-labelledby="draft-heading"
          className="lg:sticky lg:top-20 lg:order-2 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:pr-1"
        >
          <h2 id="draft-heading" className="mb-4 text-lg font-semibold">
            {pending ? "Generated draft: edit and approve" : "Generated draft"}
          </h2>

          {pending ? (
            <div className="flex flex-col gap-5">
              {suggestion.unknown.length > 0 || !suggestion.primary ? (
                <Alert tone="info">
                  {suggestion.unknown.length > 0
                    ? `The model suggested categories that don't exist (${suggestion.unknown.join(", ")}); they were left out. `
                    : null}
                  {!suggestion.primary ? "Choose a primary category." : null}
                </Alert>
              ) : null}
              <ApproveForm
                action={approveDraft.bind(null, draft.id)}
                categories={categories.map((c) => ({ slug: c.slug, name: c.name }))}
                generated={{
                  headline: draft.headline ?? "",
                  summary: draft.summary ?? "",
                  expandedSummary: draft.expanded_summary ?? "",
                  imageUrl: "",
                  tags: draft.suggested_tags.join(", "),
                  importance: String(draft.importance_score ?? 5),
                  primaryCategory: suggestion.primary ?? "",
                  otherCategories: suggestion.others.join(","),
                }}
              />
              <RejectForm action={rejectDraft.bind(null, draft.id)} />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <ReviewOutcome draft={draft} clusterId={draft.cluster.id} />
              <ReadOnlyDraft
                headline={draft.headline}
                summary={draft.summary}
                expanded={draft.expanded_summary}
                categories={draft.suggested_categories.map((s) => categoryName.get(s) ?? `${s} (unknown)`)}
                tags={draft.suggested_tags}
              />
            </div>
          )}
        </section>

        <section aria-labelledby="sources-heading" className="lg:order-1">
          <h2 id="sources-heading" className="mb-4 text-lg font-semibold">
            Source articles ({articles.length})
          </h2>

          {unmatchedCitations.length > 0 ? (
            <div className="mb-4">
              <Alert tone="error">
                The draft cites {unmatchedCitations.length === 1 ? "a link" : "links"} that{" "}
                {unmatchedCitations.length === 1 ? "isn't" : "aren't"} one of these articles. Check{" "}
                {unmatchedCitations.length === 1 ? "it" : "them"} before publishing:
                <ul className="mt-1 list-disc pl-5">
                  {unmatchedCitations.map((c, i) => (
                    <li key={i} className="break-all">
                      {c.url ?? c.article_id ?? "(empty citation)"}
                    </li>
                  ))}
                </ul>
              </Alert>
            </div>
          ) : null}

          <ol className="flex flex-col gap-4" aria-label="Source articles">
            {articles.map((a, i) => (
              <li key={a.id}>
                <SourceArticle article={a} flags={flags.get(a.id)!} open={i === 0} />
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

type Article = {
  id: string;
  title: string;
  url: string;
  author: string | null;
  published_at: string | null;
  excerpt: string | null;
  extracted_text: string | null;
  isPrimary: boolean;
  source: { name: string } | null;
};

function SourceArticle({ article: a, flags, open }: { article: Article; flags: ArticleFlags; open: boolean }) {
  const href = safeHttpUrl(a.url);
  const words = countWordsLoose(a.extracted_text);

  return (
    <article
      aria-labelledby={`article-${a.id}`}
      className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap gap-1.5">
        {a.isPrimary ? <Badge>Primary</Badge> : null}
        {flags.addedLater ? <Badge tone="info">Added after generation</Badge> : <Badge tone="neutral">Sent to model</Badge>}
        {flags.cited ? <Badge tone="good">Cited by draft</Badge> : null}
      </div>
      <p className="mt-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
        {a.source?.name ?? "Unknown source"}
        <span className="font-normal text-zinc-500">
          {" · "}
          <DateTime iso={a.published_at} />
          {a.author ? ` · ${a.author}` : null}
        </span>
      </p>
      <h3 id={`article-${a.id}`} className="mt-1 font-semibold leading-snug">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="hover:underline">
            {a.title} <span aria-hidden>↗</span>
          </a>
        ) : (
          a.title
        )}
      </h3>
      <p className="mt-0.5 break-all text-xs text-zinc-500">{displayUrl(a.url)}</p>

      {a.extracted_text ? (
        <details open={open} className="mt-3 group">
          <summary className="cursor-pointer text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Extracted text · {words} words
          </summary>
          <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-line rounded-lg bg-zinc-50 p-3 text-sm leading-relaxed text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
            {a.extracted_text}
          </div>
        </details>
      ) : (
        <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          No text was extracted from this article. Open the original to check the facts.
          {a.excerpt ? <p className="mt-2 text-zinc-700 dark:text-zinc-300">Feed excerpt: {a.excerpt}</p> : null}
        </div>
      )}
    </article>
  );
}

function StatusBadge({ reviewerStatus, generationStatus }: { reviewerStatus: string; generationStatus: string }) {
  if (generationStatus !== "completed") return <Badge tone="bad">Generation failed</Badge>;
  if (reviewerStatus === "approved") return <Badge tone="good">Approved</Badge>;
  if (reviewerStatus === "rejected") return <Badge tone="bad">Rejected</Badge>;
  return <Badge tone="warn">Pending review</Badge>;
}

function ReviewOutcome({
  draft,
  clusterId,
}: {
  clusterId: string;
  draft: {
    generation_status: string;
    generation_error: string | null;
    reviewer_status: string;
    reviewer_notes: string | null;
    reviewed_at: string | null;
    reviewer: { display_name: string | null } | null;
    post: { id: string; status: string } | null;
  };
}) {
  if (draft.generation_status !== "completed") {
    return (
      <Alert tone="error">
        Generation failed{draft.generation_error ? `: ${draft.generation_error}` : "."}
        <span className="mt-1 block">
          The next <code className="text-xs">inshortsai generate</code> run retries it automatically (up to its failure
          limit). To retry now: <code className="break-all text-xs">inshortsai generate -c {clusterId}</code>
        </span>
      </Alert>
    );
  }
  const who = draft.reviewer?.display_name ? ` by ${draft.reviewer.display_name}` : "";
  return (
    <Alert tone={draft.reviewer_status === "approved" ? "success" : "info"}>
      {draft.reviewer_status === "approved" ? "Approved" : "Rejected"}
      {who}
      {draft.reviewed_at ? (
        <>
          {" on "}
          <DateTime iso={draft.reviewed_at} />
        </>
      ) : null}
      .
      {draft.reviewer_notes ? <span className="mt-1 block">Notes: {draft.reviewer_notes}</span> : null}
      {draft.post ? (
        <span className="mt-1 block">
          {draft.post.status === "published" ? (
            <Link href={`/p/${draft.post.id}`} className="font-medium underline">
              View the published post
            </Link>
          ) : (
            "The post is currently unpublished."
          )}{" "}
          ·{" "}
          <Link href={`/admin/posts/${draft.post.id}/edit`} className="font-medium underline">
            Edit post
          </Link>
        </span>
      ) : null}
    </Alert>
  );
}

function ReadOnlyDraft({
  headline,
  summary,
  expanded,
  categories,
  tags,
}: {
  headline: string | null;
  summary: string | null;
  expanded: string | null;
  categories: string[];
  tags: string[];
}) {
  return (
    <div className="rounded-xl border border-zinc-200 p-4 text-sm dark:border-zinc-800">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">As generated</p>
      <p className="mt-2 font-semibold">{headline ?? "(no headline)"}</p>
      {summary ? <p className="mt-2 leading-relaxed text-zinc-700 dark:text-zinc-300">{summary}</p> : null}
      {expanded ? <p className="mt-2 leading-relaxed text-zinc-600 dark:text-zinc-400">{expanded}</p> : null}
      {categories.length ? <p className="mt-3 text-zinc-500">Categories: {categories.join(", ")}</p> : null}
      {tags.length ? <p className="mt-1 text-zinc-500">Tags: {tags.join(", ")}</p> : null}
    </div>
  );
}

const RELATED_STATE: Record<RelatedStory["state"], { label: string; tone: "neutral" | "good" | "warn" | "bad" | "info" }> = {
  not_drafted: { label: "No draft yet", tone: "neutral" },
  pending_review: { label: "Pending review", tone: "warn" },
  published: { label: "Published", tone: "good" },
  unpublished: { label: "Unpublished", tone: "neutral" },
  rejected: { label: "Rejected", tone: "bad" },
};

/** Clustering wasn't sure these are different stories; let the reviewer decide. */
function PossibleDuplicates({ related, pending }: { related: RelatedStory[]; pending: boolean }) {
  return (
    <section
      aria-labelledby="duplicates-heading"
      className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
    >
      <h2 id="duplicates-heading" className="font-semibold">
        Possibly the same story as {related.length === 1 ? "another story" : `${related.length} other stories`}
      </h2>
      <p className="mt-1">
        These looked similar, but not similar enough to merge automatically.
        {pending ? " If one of them covers the same news, publish only one and reject the other as a duplicate." : null}
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {related.map((r) => {
          const state = RELATED_STATE[r.state];
          return (
            <li key={r.clusterId} className="rounded-lg bg-white/70 p-3 dark:bg-black/20">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={state.tone}>{state.label}</Badge>
                {r.similarity !== null ? <span>{Math.round(r.similarity * 100)}% similar</span> : null}
              </div>
              <p className="mt-1 font-medium">
                {r.draftId ? (
                  <Link href={`/admin/review/${r.draftId}`} className="underline">
                    {r.headline ?? r.title}
                  </Link>
                ) : (
                  r.title
                )}
              </p>
              {r.headline && r.headline !== r.title ? <p className="text-xs opacity-80">Story: {r.title}</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
