// GET /api/feed?category=<slug>&cursor=<opaque>
// Next page of the signed-in user's feed. The first page is server-rendered by
// the feed page; the client calls this for "Load more".
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth/dal";
import { getFeedPage } from "@/lib/feed/queries";
import { logError } from "@/lib/server-forms";

const query = z.object({
  category: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(64)
    .nullish(),
  cursor: z.string().max(200).nullish(),
});

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401, headers: NO_STORE });
  }

  const params = request.nextUrl.searchParams;
  const parsed = query.safeParse({ category: params.get("category"), cursor: params.get("cursor") });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query" }, { status: 400, headers: NO_STORE });
  }

  try {
    const page = await getFeedPage({
      userId: user.id,
      categorySlug: parsed.data.category,
      cursor: parsed.data.cursor,
    });
    return NextResponse.json(page, { headers: NO_STORE });
  } catch (err) {
    logError("feed_api_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "Could not load the feed" }, { status: 500, headers: NO_STORE });
  }
}
