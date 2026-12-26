// Reads the shared post content fields (components/admin/post-fields.tsx)
// from a submitted form. Server-only: used by admin server actions.
import "server-only";

import { str } from "@/lib/server-forms";
import { postContentSchema } from "@/lib/validation/post";

export function readPostContent(formData: FormData) {
  const otherCategories = formData.getAll("otherCategories").filter((v): v is string => typeof v === "string");
  // Echoed back on validation errors so the form keeps what was typed.
  const values = {
    headline: str(formData, "headline").replace(/\s+/g, " "),
    summary: str(formData, "summary"),
    expandedSummary: str(formData, "expandedSummary"),
    imageUrl: str(formData, "imageUrl"),
    tags: str(formData, "tags"),
    importance: str(formData, "importance"),
    primaryCategory: str(formData, "primaryCategory"),
    otherCategories: otherCategories.join(","),
  };

  const parsed = postContentSchema.safeParse({
    ...values,
    otherCategories,
    tags: values.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  });

  return { values, parsed };
}

/** Primary first, then the others (without repeating the primary). */
export function categorySlugs(primary: string, others: string[]) {
  return [primary, ...others.filter((c) => c !== primary)];
}
