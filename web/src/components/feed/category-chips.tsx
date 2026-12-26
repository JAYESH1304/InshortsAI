import Link from "next/link";

import type { CategoryRef } from "@/lib/feed/types";

function chipClass(active: boolean) {
  return `block whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
    active
      ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
      : "border-zinc-200 text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100"
  }`;
}

export function CategoryChips({ categories, active }: { categories: CategoryRef[]; active: string | null }) {
  return (
    <nav aria-label="Filter by category" className="-mx-5 overflow-x-auto px-5 py-1 [scrollbar-width:none]">
      <ul className="flex w-max gap-2">
        <li>
          <Link href="/" aria-current={active === null ? "page" : undefined} className={chipClass(active === null)}>
            All
          </Link>
        </li>
        {categories.map((c) => (
          <li key={c.slug}>
            <Link
              href={`/?category=${c.slug}`}
              aria-current={active === c.slug ? "page" : undefined}
              className={chipClass(active === c.slug)}
            >
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
