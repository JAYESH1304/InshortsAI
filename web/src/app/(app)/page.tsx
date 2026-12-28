import { EmptyState } from "@/components/empty-state";
import { CategoryChips } from "@/components/feed/category-chips";
import { FeedList } from "@/components/feed/feed-list";
import { requireOnboardedUser } from "@/lib/auth/dal";
import { getCategories } from "@/lib/data/interests";
import { getFeedPage } from "@/lib/feed/queries";

export default async function FeedPage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const requested = typeof params.category === "string" ? params.category : null;

  const { user } = await requireOnboardedUser(requested ? `/?category=${encodeURIComponent(requested)}` : "/");

  const categories = await getCategories();
  // Unknown category in the URL: fall back to everything rather than erroring.
  const active = categories.some((c) => c.slug === requested) ? requested : null;
  const page = await getFeedPage({ userId: user.id, categorySlug: active });

  return (
    // Exactly the screen height below the header (3.5rem) and the remaining page padding
    // (2 x 0.75rem, half of it taken back with -my-3), so the page itself never scrolls; the
    // feed scrolls one card at a time inside it.
    <div className="-my-3 flex h-[calc(100dvh-5rem)] min-h-[26rem] flex-col gap-3">
      <h1 className="sr-only">Your AI news feed</h1>
      <CategoryChips categories={categories} active={active} />
      {page.items.length === 0 ? (
        <EmptyState title={active ? "No stories in this category yet" : "No stories yet"}>
          New stories are added after editorial review. Check back soon.
        </EmptyState>
      ) : (
        // key: a new category is a new list, so reset paging state.
        <FeedList key={active ?? "all"} initial={page} category={active} />
      )}
    </div>
  );
}
