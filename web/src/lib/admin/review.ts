// Pure helpers for the reviewer dashboard (no server or client dependencies),
// unit-tested in tests/unit/admin.spec.ts.

export type CitedSource = { article_id?: string | null; url?: string | null };

/**
 * Split the model's suggested category slugs into the form's primary and other
 * categories. Unknown slugs (the model invented a category) are reported so the
 * reviewer can see them, and never pre-selected.
 */
export function splitCategorySuggestions(suggested: string[], known: string[]) {
  const knownSet = new Set(known);
  const valid = [...new Set(suggested.filter((s) => knownSet.has(s)))];
  const unknown = [...new Set(suggested.filter((s) => !knownSet.has(s)))];
  return { primary: valid[0] ?? null, others: valid.slice(1), unknown };
}

/** Read the draft's `sources` JSON defensively: it is model output. */
export function parseCitedSources(value: unknown): CitedSource[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    .map((v) => ({
      article_id: typeof v.article_id === "string" ? v.article_id : null,
      url: typeof v.url === "string" ? v.url : null,
    }));
}

export type ArticleForFlags = { id: string; url: string; canonical_url: string };

export type ArticleFlags = {
  /** Text of this article was sent to the model. */
  sentToModel: boolean;
  /** The draft cites this article as a source. */
  cited: boolean;
  /** Joined the cluster after the draft was generated. */
  addedLater: boolean;
};

/**
 * Per-article review flags, plus citations that match none of the cluster's
 * articles (possible fabricated sources the reviewer should check).
 * An empty inputArticleIds means "the whole cluster was sent".
 */
export function reviewFlags(articles: ArticleForFlags[], inputArticleIds: string[], cited: CitedSource[]) {
  const input = new Set(inputArticleIds);
  const matches = (c: CitedSource, a: ArticleForFlags) =>
    (!!c.article_id && c.article_id === a.id) || (!!c.url && (c.url === a.url || c.url === a.canonical_url));

  const flags = new Map<string, ArticleFlags>();
  for (const a of articles) {
    const sent = input.size === 0 || input.has(a.id);
    flags.set(a.id, { sentToModel: sent, cited: cited.some((c) => matches(c, a)), addedLater: !sent });
  }

  const unmatchedCitations = cited.filter((c) => !articles.some((a) => matches(c, a)));
  return { flags, unmatchedCitations };
}

/** Only http(s) links are rendered as clickable. */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** "news.example.com/2026/story" for display next to a link. */
export function displayUrl(url: string, max = 60): string {
  try {
    const u = new URL(url);
    const text = `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  } catch {
    return url.length > max ? `${url.slice(0, max - 1)}…` : url;
  }
}

export const countWordsLoose = (s: string | null | undefined) => (s ? s.trim().split(/\s+/).filter(Boolean).length : 0);
