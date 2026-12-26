// Shape of a post as the UI sees it. Shared by server code, API responses and
// client components, so it must stay plain JSON.

export type CategoryRef = { slug: string; name: string };

export type SourceRef = {
  name: string;
  title: string | null;
  url: string;
};

export type FeedItem = {
  id: string;
  headline: string;
  summary: string;
  expandedSummary: string | null;
  imageUrl: string | null;
  tags: string[];
  publishedAt: string;
  primaryCategory: CategoryRef | null;
  categories: CategoryRef[];
  sources: SourceRef[];
  isBookmarked: boolean;
  /** Main feed only: the reader had already seen this post when the feed was ranked. */
  seen?: boolean;
};

export type FeedPage = {
  items: FeedItem[];
  /** Opaque cursor for the next page, or null when there are no more posts. */
  nextCursor: string | null;
};
