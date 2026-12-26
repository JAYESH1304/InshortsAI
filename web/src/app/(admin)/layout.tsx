import Link from "next/link";

import { Brand } from "@/components/brand";

const navLink =
  "rounded-md px-2.5 py-1.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100";

// Wider layout for the reviewer dashboard (sources and draft side by side).
// Static on purpose: it must not reveal anything admin-specific, because it
// also wraps the 404 that non-admins see. Each page checks requireAdmin()
// and then renders <AdminNav>.
export default function AdminLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-5">
          <Brand />
          <nav className="flex items-center gap-1">
            <Link href="/" className={navLink}>
              Feed
            </Link>
            <Link href="/settings" className={navLink}>
              Settings
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 py-6">{children}</main>
    </div>
  );
}
