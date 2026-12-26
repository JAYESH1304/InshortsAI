"use client";

// Tells the server which posts the reader has actually seen: a card counts as
// seen once at least 60% of it has been on screen for a second. Seen posts are
// sent in small batches (and on leaving the page) to POST /api/seen, and move
// below unseen ones the next time the feed is ranked.
import { useEffect, useState } from "react";

const VISIBLE_RATIO = 0.6;
const DWELL_MS = 1000;
const FLUSH_DELAY_MS = 2000;
const MAX_BATCH = 50;

export function sendSeen(postIds: string[], keepalive = false): Promise<void> {
  if (postIds.length === 0) return Promise.resolve();
  return fetch("/api/seen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postIds: postIds.slice(0, MAX_BATCH) }),
    keepalive,
  })
    .then(() => undefined)
    .catch(() => undefined); // best effort: a lost batch only affects ordering
}

class SeenReporter {
  private sent = new Set<string>();
  private queue = new Set<string>();
  private dwell = new Map<string, number>();
  private elements = new Map<Element, string>();
  private flushTimer: number | null = null;
  private io: IntersectionObserver | null = null;

  private onVisibility = () => {
    if (document.visibilityState === "hidden") this.flush(true);
  };
  private onPageHide = () => this.flush(true);

  start() {
    this.io = new IntersectionObserver((entries) => this.onEntries(entries), { threshold: [0, VISIBLE_RATIO, 1] });
    this.elements.forEach((_, el) => this.io!.observe(el));
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onPageHide);
  }

  stop() {
    this.io?.disconnect();
    this.io = null;
    this.dwell.forEach((t) => window.clearTimeout(t));
    this.dwell.clear();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onPageHide);
    this.flush(true);
  }

  /** Ref-callback helper: watch this card unless the post was already seen. */
  track = (el: Element | null, postId: string, alreadySeen: boolean) => {
    if (!el || alreadySeen || this.sent.has(postId)) return;
    this.elements.set(el, postId);
    this.io?.observe(el);
    return () => {
      this.elements.delete(el);
      this.io?.unobserve(el);
    };
  };

  private onEntries(entries: IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const postId = this.elements.get(entry.target);
      if (!postId || this.sent.has(postId)) continue;
      const pending = this.dwell.get(postId);
      if (entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO) {
        if (pending === undefined) {
          this.dwell.set(
            postId,
            window.setTimeout(() => {
              this.dwell.delete(postId);
              this.markSeen(postId);
            }, DWELL_MS),
          );
        }
      } else if (pending !== undefined) {
        window.clearTimeout(pending);
        this.dwell.delete(postId);
      }
    }
  }

  private markSeen(postId: string) {
    if (this.sent.has(postId)) return;
    this.sent.add(postId);
    this.queue.add(postId);
    if (this.flushTimer === null) this.flushTimer = window.setTimeout(() => this.flush(), FLUSH_DELAY_MS);
  }

  private flush(keepalive = false) {
    if (this.flushTimer !== null) window.clearTimeout(this.flushTimer);
    this.flushTimer = null;
    while (this.queue.size > 0) {
      const batch = [...this.queue].slice(0, MAX_BATCH);
      batch.forEach((id) => this.queue.delete(id));
      void sendSeen(batch, keepalive);
    }
  }
}

/** `track(element, postId, alreadySeen)` for each card's ref callback. */
export function useSeenTracker() {
  const [reporter] = useState(() => new SeenReporter());
  useEffect(() => {
    reporter.start();
    return () => reporter.stop();
  }, [reporter]);
  return reporter.track;
}
