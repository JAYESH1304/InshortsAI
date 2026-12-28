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

// One story per screen, like a reels feed: the list is a scroll container that snaps
// to exactly one slide at a time (snap-always: a fast flick still stops at the next one).
const slide = "h-full shrink-0 snap-start snap-always";

export function FeedList({ initial, category }: Props) {
  const [items, setItems] = useState<FeedItem[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const sentinel = useRef<HTMLLIElement>(null);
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

  // Mouse wheels and trackpads: one gesture moves exactly one story. (Touch swipes are
  // handled by CSS scroll snapping alone.) A trackpad sends a burst of wheel events per
  // swipe, so events less than 250 ms apart count as the same gesture.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    let lastEvent = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // pinch-zoom, sideways
      e.preventDefault();
      const now = e.timeStamp;
      const sameGesture = now - lastEvent < 250;
      lastEvent = now;
      if (sameGesture) return;
      const slides = [...el.children] as HTMLElement[];
      const current = slides.findIndex((s) => s.offsetTop >= el.scrollTop - s.offsetHeight / 2);
      const target = slides[Math.min(Math.max(current + Math.sign(e.deltaY), 0), slides.length - 1)];
      el.scrollTo({ top: target.offsetTop, behavior: "smooth" });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Load the next page while the reader is still 3 stories away from the end.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !list.current || !cursor || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { root: list.current, rootMargin: "300% 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cursor, error, loadMore]);

  return (
    <ul
      ref={list}
      aria-label="News"
      // Focusable so arrow keys, Page Up/Down and Space move between stories.
      tabIndex={0}
      className="relative flex min-h-0 flex-1 snap-y snap-mandatory flex-col gap-4 overflow-y-auto overscroll-contain rounded-2xl outline-none [scrollbar-width:none] focus-visible:ring-2 focus-visible:ring-zinc-400 [&::-webkit-scrollbar]:hidden"
    >
      {items.map((post, i) => (
        <Fragment key={post.id}>
          {i === firstSeen ? (
            <li aria-label="Already seen" className={`${slide} flex flex-col items-center justify-center gap-2 px-6 text-center`}>
              <p className="text-lg font-semibold tracking-tight">
                {i === 0 ? "No new stories since your last visit" : "You're up to date"}
              </p>
              <p className="text-sm text-zinc-500">Keep scrolling for stories you&apos;ve already seen.</p>
            </li>
          ) : null}
          <li ref={(el) => track(el, post.id, post.seen === true)} data-post-id={post.id} className={slide}>
            <NewsCard post={post} priority={i === 0} fullScreen />
          </li>
        </Fragment>
      ))}

      <li ref={sentinel} aria-label="End of feed" className={`${slide} flex flex-col items-center justify-center gap-3 px-6 text-center`}>
        {cursor ? (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loading}
            className="inline-flex h-10 items-center rounded-full border border-zinc-300 px-5 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : (
          <>
            <p className="text-lg font-semibold tracking-tight">You&apos;re all caught up.</p>
            <p className="text-sm text-zinc-500">New stories are added after editorial review. Check back later.</p>
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            Couldn&apos;t load more stories. Check your connection and try again.
          </p>
        ) : null}
      </li>
    </ul>
  );
}
