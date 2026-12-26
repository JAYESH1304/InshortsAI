"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import type { FeedItem, FeedPage } from "@/lib/feed/types";

import { NewsCard } from "./news-card";
import { useSeenTracker } from "./seen-tracker";

type Props = {
  initial: FeedPage;
  category: string | null;
};

export function FeedList({ initial, category }: Props) {
  const [items, setItems] = useState<FeedItem[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const track = useSeenTracker();
  const firstSeen = category ? -1 : items.findIndex((p) => p.seen);

  const loadMore = useCallback(async () => {
    if (!cursor || loading) return;
    setLoading(true);
    setError(false);
    try {
      const params = new URLSearchParams({ cursor });
      if (category) params.set("category", category);
      const res = await fetch(`/api/feed?${params}`);
      if (res.status === 401) {
        // Session expired: log in again and come back here.
        router.push(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const page: FeedPage = await res.json();
      setItems((prev) => {
        // Defensive de-duplication: never show the same post twice.
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.items.filter((p) => !seen.has(p.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [category, cursor, loading, router]);

  // Load the next page automatically when the end of the list scrolls into view.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cursor, error, loadMore]);

  return (
    <div className="flex flex-col gap-5">
      <ul className="flex flex-col gap-5" aria-label="News">
        {items.map((post, i) => (
          <Fragment key={post.id}>
            {i === firstSeen ? (
              <li aria-label="Already seen" className="flex items-center gap-3 pt-2 text-sm text-zinc-500">
                <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                <span className="whitespace-nowrap">
                  {i === 0 ? "No new stories since your last visit. Here's what you've seen." : "Stories you've already seen"}
                </span>
                <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              </li>
            ) : null}
            <li ref={(el) => track(el, post.id, post.seen === true)} data-post-id={post.id}>
              <NewsCard post={post} priority={i === 0} />
            </li>
          </Fragment>
        ))}
      </ul>

      <div ref={sentinel} className="flex flex-col items-center gap-2 py-2">
        {cursor ? (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loading}
            className="inline-flex h-10 items-center rounded-full border border-zinc-300 px-5 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : items.length > 0 ? (
          <p className="text-sm text-zinc-500">You&apos;re all caught up.</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            Couldn&apos;t load more stories. Check your connection and try again.
          </p>
        ) : null}
      </div>
    </div>
  );
}
