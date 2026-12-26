// Keyset pagination cursor (category feeds, newest first): the (published_at, id)
// of the last post on a page.
// The next page is everything strictly older, so new posts published while a
// user scrolls never shift or duplicate what they already saw.
// Pure module (works in Node and the browser) so it can be unit tested.

export type Cursor = { publishedAt: string; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toBase64Url(s: string): string {
  let binary = "";
  new TextEncoder().encode(s).forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string {
  const binary = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function encodeCursor(cursor: Cursor): string {
  return toBase64Url(JSON.stringify([cursor.publishedAt, cursor.id]));
}

/** Returns null for anything malformed, never throws. */
export function decodeCursor(raw: string | null | undefined): Cursor | null {
  if (!raw || raw.length > 200) return null;
  try {
    const value: unknown = JSON.parse(fromBase64Url(raw));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [publishedAt, id] = value;
    if (typeof publishedAt !== "string" || typeof id !== "string") return null;
    if (!UUID.test(id) || Number.isNaN(Date.parse(publishedAt))) return null;
    return { publishedAt, id };
  } catch {
    return null;
  }
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

// Ranked feed (Job 10) cursor: the moment the feed was ranked (`asOf`), and the
// position reached. Every page of one scroll session is cut from the same ranking
// (same posts, same "seen" set, same recency), so pages don't overlap or skip while
// new posts are published or other cards get marked as seen. (For posts removed
// mid-scroll, see pageOf in ranking.ts.)
export type RankedCursor = { asOf: string; offset: number; lastId: string };

const MAX_OFFSET = 10_000;

export function encodeRankedCursor(cursor: RankedCursor): string {
  return toBase64Url(JSON.stringify(["r", cursor.asOf, cursor.offset, cursor.lastId]));
}

/** Returns null for anything malformed, never throws. */
export function decodeRankedCursor(raw: string | null | undefined): RankedCursor | null {
  if (!raw || raw.length > 200) return null;
  try {
    const value: unknown = JSON.parse(fromBase64Url(raw));
    if (!Array.isArray(value) || value.length !== 4 || value[0] !== "r") return null;
    const [, asOf, offset, lastId] = value;
    if (typeof asOf !== "string" || Number.isNaN(Date.parse(asOf))) return null;
    if (!Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET) return null;
    if (typeof lastId !== "string" || !UUID.test(lastId)) return null;
    return { asOf, offset, lastId };
  } catch {
    return null;
  }
}
