"use client";

import { useState } from "react";

// Native share sheet on phones; copy-link fallback elsewhere. Shared links open
// /p/<id>, which asks logged-out visitors to sign in first.
export function ShareButton({ postId, headline }: { postId: string; headline: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const share = async () => {
    const url = `${window.location.origin}/p/${postId}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: headline, text: headline, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return; // user closed the sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
    setTimeout(() => setStatus("idle"), 2500);
  };

  return (
    <span className="relative z-10 inline-flex items-center">
      <button
        type="button"
        onClick={share}
        aria-label="Share"
        title="Share"
        className="inline-flex size-9 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6" />
        </svg>
      </button>
      <span role="status" aria-live="polite" className="absolute right-full mr-1 whitespace-nowrap text-xs text-zinc-500">
        {status === "copied" ? "Link copied" : status === "failed" ? "Couldn't copy link" : ""}
      </span>
    </span>
  );
}
