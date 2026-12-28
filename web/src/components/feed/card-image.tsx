"use client";

import { useState } from "react";

// Calm gradient per category, used when a post has no image or it fails to load.
const GRADIENTS: Record<string, string> = {
  "models-benchmarks": "from-indigo-600 to-slate-800",
  "big-tech": "from-sky-600 to-slate-800",
  "tools-launches": "from-violet-600 to-slate-800",
  "practical-use-cases": "from-amber-600 to-stone-800",
  research: "from-blue-700 to-slate-900",
  "safety-risks": "from-rose-600 to-stone-800",
  "startups-funding": "from-emerald-600 to-slate-800",
  "science-medicine": "from-teal-600 to-slate-800",
};

export function CardImage({
  src,
  alt,
  categorySlug,
  categoryName,
  priority = false,
  fill = false,
}: {
  src: string | null;
  alt: string;
  categorySlug?: string;
  categoryName?: string;
  priority?: boolean;
  /** Fill the parent's height (full-screen feed cards) instead of a fixed 16:9 box. */
  fill?: boolean;
}) {
  const box = fill ? "h-full w-full" : "aspect-[16/9] w-full";
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={categoryName ? `${categoryName} illustration` : "InshortsAI illustration"}
        className={`relative ${box} overflow-hidden bg-gradient-to-br ${
          GRADIENTS[categorySlug ?? ""] ?? "from-zinc-600 to-zinc-900"
        }`}
      >
        <span aria-hidden className="absolute -bottom-6 right-3 select-none text-[7rem] font-bold leading-none tracking-tighter text-white/10">
          AI
        </span>
      </div>
    );
  }

  return (
    // Post images come from many publisher domains, so next/image's allow-list
    // doesn't fit; a plain lazy-loaded <img> with no referrer is used instead.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${box} bg-zinc-100 object-cover dark:bg-zinc-900`}
    />
  );
}
