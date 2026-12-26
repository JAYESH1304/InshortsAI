// PUT    /api/bookmarks/:postId  → save a post   (idempotent)
// DELETE /api/bookmarks/:postId  → unsave a post (idempotent)
// RLS ensures users only touch their own bookmarks and only published posts.
import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/dal";
import { isUuid } from "@/lib/feed/cursor";
import { logError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "private, no-store" };

async function resolve(ctx: RouteContext<"/api/bookmarks/[postId]">) {
  const { postId } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Authentication required" }, { status: 401, headers: NO_STORE }) };
  }
  if (!isUuid(postId)) {
    return { error: NextResponse.json({ error: "Post not found" }, { status: 404, headers: NO_STORE }) };
  }
  return { postId, userId: user.id };
}

export async function PUT(_req: Request, ctx: RouteContext<"/api/bookmarks/[postId]">) {
  const r = await resolve(ctx);
  if ("error" in r) return r.error;

  const supabase = await createClient();
  const { error } = await supabase
    .from("bookmarks")
    .upsert({ user_id: r.userId, post_id: r.postId }, { onConflict: "user_id,post_id", ignoreDuplicates: true });

  if (error) {
    // 42501: RLS rejected it (post missing or unpublished). 23503: no such post.
    if (error.code === "42501" || error.code === "23503") {
      return NextResponse.json({ error: "Post not found" }, { status: 404, headers: NO_STORE });
    }
    logError("bookmark_add_failed", { code: error.code, message: error.message });
    return NextResponse.json({ error: "Could not save bookmark" }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ bookmarked: true }, { headers: NO_STORE });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/bookmarks/[postId]">) {
  const r = await resolve(ctx);
  if ("error" in r) return r.error;

  const supabase = await createClient();
  const { error } = await supabase.from("bookmarks").delete().eq("user_id", r.userId).eq("post_id", r.postId);
  if (error) {
    logError("bookmark_remove_failed", { code: error.code, message: error.message });
    return NextResponse.json({ error: "Could not remove bookmark" }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ bookmarked: false }, { headers: NO_STORE });
}
