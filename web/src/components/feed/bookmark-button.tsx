"use client";

import { useState, useTransition } from "react";

export function BookmarkButton({ postId, initial }: { postId: string; initial: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState(false);
  const [pending, startTransition] = useTransition();

  const toggle = () => {
    const next = !saved;
    setSaved(next); // optimistic
    setError(false);
    startTransition(async () => {
      try {
        // keepalive: the change still reaches the server if the user navigates away right after tapping.
        const res = await fetch(`/api/bookmarks/${postId}`, { method: next ? "PUT" : "DELETE", keepalive: true });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setSaved(!next);
        setError(true);
      }
    });
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      aria-pressed={saved}
      aria-label={saved ? "Remove bookmark" : "Bookmark"}
      title={error ? "Couldn't update bookmark. Try again." : saved ? "Remove bookmark" : "Bookmark"}
      className={`relative z-10 inline-flex size-9 items-center justify-center rounded-full transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
        error ? "text-red-600" : saved ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"
      }`}
    >
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.2a.3.3 0 0 1-.48.24L12 16l-6.02 4.44a.3.3 0 0 1-.48-.24V4a.5.5 0 0 1 .5-.5Z" />
      </svg>
    </button>
  );
}
