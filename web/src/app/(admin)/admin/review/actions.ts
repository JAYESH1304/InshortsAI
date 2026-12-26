"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { categorySlugs, readPostContent } from "@/lib/admin/post-form";
import { isCurrentUserAdmin } from "@/lib/auth/dal";
import { isUuid } from "@/lib/feed/cursor";
import type { FormState } from "@/lib/forms";
import { logError, str, validationError } from "@/lib/server-forms";
import { createClient } from "@/lib/supabase/server";
import { reviewerNotesSchema } from "@/lib/validation/post";

const NOT_ADMIN: FormState = { status: "error", message: "Only admins can review stories." };

/** Turn approve/reject errors into messages a reviewer can act on. */
function reviewErrorMessage(event: string, error: PostgrestError): string {
  switch (error.code) {
    case "55000":
      return "This story has already been reviewed (perhaps in another tab). Reload the page to see its current state.";
    case "P0002":
      return "This draft no longer exists.";
    case "22023":
      return error.message; // our own validation messages (categories, missing sources)
    case "42501":
      return "Only admins can review stories.";
    default:
      logError(event, { code: error.code, message: error.message });
      return "Something went wrong. Please try again.";
  }
}

/** Approve a draft, publishing the (possibly edited) content in the form. */
export async function approveDraft(draftId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(draftId)) return { status: "error", message: "This draft no longer exists." };
  if (!(await isCurrentUserAdmin())) return NOT_ADMIN;

  const { values, parsed } = readPostContent(formData);
  const notes = reviewerNotesSchema.safeParse(str(formData, "reviewerNotes"));
  const allValues = { ...values, reviewerNotes: str(formData, "reviewerNotes") };
  if (!parsed.success) return validationError(parsed.error, allValues);
  if (!notes.success) return { status: "error", fieldErrors: { reviewerNotes: [notes.error.issues[0].message] }, values: allValues };

  const d = parsed.data;
  const supabase = await createClient();
  // Every field is passed explicitly, so the post holds exactly what the
  // reviewer saw and approved. The draft keeps the original generated text.
  const { data: postId, error } = await supabase.rpc("approve_draft", {
    p_draft_id: draftId,
    p_headline: d.headline,
    p_summary: d.summary,
    p_expanded_summary: d.expandedSummary,
    p_category_slugs: categorySlugs(d.primaryCategory, d.otherCategories),
    p_tags: d.tags,
    p_image_url: d.imageUrl,
    p_importance_score: d.importance,
    p_reviewer_notes: notes.data || undefined,
  });

  if (error) return { status: "error", message: reviewErrorMessage("approve_draft_failed", error), values: allValues };
  redirect(`/admin/review?notice=approved&post=${postId}`);
}

export async function rejectDraft(draftId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(draftId)) return { status: "error", message: "This draft no longer exists." };
  if (!(await isCurrentUserAdmin())) return NOT_ADMIN;

  const raw = str(formData, "rejectNotes");
  const notes = reviewerNotesSchema.safeParse(raw);
  if (!notes.success) {
    return { status: "error", fieldErrors: { rejectNotes: [notes.error.issues[0].message] }, values: { rejectNotes: raw } };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_draft", {
    p_draft_id: draftId,
    p_reviewer_notes: notes.data || undefined,
  });

  if (error) return { status: "error", message: reviewErrorMessage("reject_draft_failed", error), values: { rejectNotes: raw } };
  redirect("/admin/review?notice=rejected");
}
