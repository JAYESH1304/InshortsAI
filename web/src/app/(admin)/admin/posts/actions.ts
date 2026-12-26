"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { categorySlugs, readPostContent } from "@/lib/admin/post-form";
import { isCurrentUserAdmin } from "@/lib/auth/dal";
import { isUuid } from "@/lib/feed/cursor";
import type { FormState } from "@/lib/forms";
import { logError, validationError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";
import { postStatusSchema } from "@/lib/validation/post";

export async function updatePost(postId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(postId)) return { status: "error", message: "This post no longer exists." };
  if (!(await isCurrentUserAdmin())) return { status: "error", message: "Only admins can edit posts." };

  const { values, parsed } = readPostContent(formData);
  if (!parsed.success) return validationError(parsed.error, values);

  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_post", {
    p_post_id: postId,
    p_headline: d.headline,
    p_summary: d.summary,
    p_category_slugs: categorySlugs(d.primaryCategory, d.otherCategories),
    p_expanded_summary: d.expandedSummary,
    p_image_url: d.imageUrl,
    p_tags: d.tags,
    p_importance_score: d.importance,
  });

  if (error) {
    if (error.code === "22023") return { status: "error", message: error.message, values };
    if (error.code === "P0002") return { status: "error", message: "This post no longer exists.", values };
    logError("admin_update_post_failed", { code: error.code, message: error.message });
    return { status: "error", message: "Couldn't save the post. Please try again.", values };
  }

  redirect("/admin/posts?notice=updated");
}

/** Publish or unpublish a post. Unpublished posts disappear from feeds, links and Saved. */
export async function setPostStatus(postId: string, status: string): Promise<FormState> {
  const parsed = postStatusSchema.safeParse(status);
  if (!isUuid(postId) || !parsed.success) return { status: "error", message: "Invalid request." };
  if (!(await isCurrentUserAdmin())) return { status: "error", message: "Only admins can change posts." };

  const supabase = await createClient();
  const { data, error } = await supabase.from("posts").update({ status: parsed.data }).eq("id", postId).select("id");
  if (error) {
    logError("set_post_status_failed", { postId, code: error.code, message: error.message });
    return { status: "error", message: "Couldn't change the status. Try again." };
  }
  if (data.length === 0) return { status: "error", message: "This post no longer exists." };

  refresh();
  return { status: "success" };
}

/** Mark a published story's new articles as seen (clears "New sources"). */
export async function dismissNewSources(clusterId: string): Promise<FormState> {
  if (!isUuid(clusterId)) return { status: "error", message: "Invalid request." };
  if (!(await isCurrentUserAdmin())) return { status: "error", message: "Only admins can change posts." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("story_clusters")
    .update({ has_new_sources: false })
    .eq("id", clusterId)
    .select("id");
  if (error) {
    logError("dismiss_new_sources_failed", { clusterId, code: error.code, message: error.message });
    return { status: "error", message: "Couldn't update the story. Try again." };
  }
  if (data.length === 0) return { status: "error", message: "This story no longer exists." };

  refresh();
  return { status: "success" };
}
