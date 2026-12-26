import Link from "next/link";

import { Brand } from "@/components/brand";

const navLink =
  "rounded-md px-2.5 py-1.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100";

// Kept static (no cookies/session reads) so it renders instantly; each page
// verifies the user itself inside the Suspense boundary from loading.tsx.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between px-5">
          <Brand />
          <nav className="flex items-center gap-1">
            <Link href="/bookmarks" className={navLink}>
              Saved
            </Link>
            <Link href="/settings" className={navLink}>
              Settings
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-5 py-6">{children}</main>
    </div>
  );
}
