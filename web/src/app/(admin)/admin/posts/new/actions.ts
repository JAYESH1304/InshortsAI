"use server";

import { redirect } from "next/navigation";

import { categorySlugs, readPostContent } from "@/lib/admin/post-form";
import { isCurrentUserAdmin } from "@/lib/auth/dal";
import type { FormState } from "@/lib/forms";
import { logError, str, validationError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";
import { adminPostSchema } from "@/lib/validation/post";

// Must match the number of source rows in new-post-form.tsx.
const SOURCE_ROWS = 3;

export async function createSamplePost(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!(await isCurrentUserAdmin())) {
    return { status: "error", message: "Only admins can create posts." };
  }

  const { values: content } = readPostContent(formData);
  const rows = Array.from({ length: SOURCE_ROWS }, (_, i) => ({
    name: str(formData, `sourceName${i}`),
    url: str(formData, `sourceUrl${i}`),
    title: str(formData, `sourceTitle${i}`),
  }));
  const values: Record<string, string> = { ...content };
  rows.forEach((r, i) => {
    values[`sourceName${i}`] = r.name;
    values[`sourceUrl${i}`] = r.url;
    values[`sourceTitle${i}`] = r.title;
  });

  // Source rows: ignore completely empty ones.
  const sources = rows.filter((s) => s.name.trim() || s.url.trim() || s.title.trim());

  const parsed = adminPostSchema.safeParse({
    ...content,
    otherCategories: formData.getAll("otherCategories").filter((v): v is string => typeof v === "string"),
    tags: content.tags.split(",").map((t) => t.trim()).filter(Boolean),
    sources,
  });
  if (!parsed.success) return validationError(parsed.error, values);

  const d = parsed.data;
  const supabase = await createClient();
  const { data: postId, error } = await supabase.rpc("admin_create_post", {
    p_headline: d.headline,
    p_summary: d.summary,
    p_expanded_summary: d.expandedSummary || undefined,
    p_image_url: d.imageUrl || undefined,
    p_category_slugs: categorySlugs(d.primaryCategory, d.otherCategories),
    p_tags: d.tags,
    p_importance_score: d.importance,
    p_sources: d.sources.map((s) => ({ name: s.name, url: s.url, title: s.title || null })),
  });

  if (error) {
    // 22023 = our validation messages from admin_create_post; safe to show.
    if (error.code === "22023") return { status: "error", message: error.message, values };
    logError("admin_create_post_failed", { code: error.code, message: error.message });
    return { status: "error", message: "Couldn't create the post. Please try again.", values };
  }

  redirect(`/p/${postId}`);
}
