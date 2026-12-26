// POST /api/seen  {"postIds": ["<uuid>", ...]}
// Records that the signed-in user has seen these posts in the feed (a card was
// on screen for a moment), so the ranked feed can move them below unseen ones.
// One "view" interaction per user and post; repeats are ignored. RLS only lets
// users record their own views, on published posts.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth/dal";
import { logError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_SEEN_BATCH = 50;

const body = z.object({ postIds: z.array(z.uuid()).min(1).max(MAX_SEEN_BATCH) });

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401, headers: NO_STORE });
  }
  // JSON only: a cross-site form can't send this content type without CORS approval.
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Expected JSON" }, { status: 415, headers: NO_STORE });
  }
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400, headers: NO_STORE });
  }
  const ids = [...new Set(parsed.data.postIds.map((id) => id.toLowerCase()))];

  const supabase = await createClient();
  const [published, already] = await Promise.all([
    supabase.from("posts").select("id").in("id", ids).eq("status", "published"),
    supabase
      .from("user_interactions")
      .select("post_id")
      .eq("user_id", user.id)
      .eq("interaction_type", "view")
      .in("post_id", ids),
  ]);
  if (published.error || already.error) {
    logError("seen_lookup_failed", { message: (published.error ?? already.error)!.message });
    return NextResponse.json({ error: "Could not record" }, { status: 500, headers: NO_STORE });
  }

  const seen = new Set(already.data.map((r) => r.post_id));
  const fresh = published.data.map((p) => p.id).filter((id) => !seen.has(id));
  if (fresh.length > 0) {
    const { error } = await supabase
      .from("user_interactions")
      .insert(fresh.map((post_id) => ({ user_id: user.id, post_id, interaction_type: "view" })));
    if (error) {
      logError("seen_insert_failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "Could not record" }, { status: 500, headers: NO_STORE });
    }
  }
  return NextResponse.json({ recorded: fresh.length }, { headers: NO_STORE });
}
