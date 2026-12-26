import { z } from "zod";

export const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

const httpUrl = z
  .string()
  .trim()
  .pipe(z.url({ protocol: /^https?$/, message: "Enter a full URL starting with https://" }));

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** Content fields shared by "new sample post", "approve draft" and "edit post". */
export const postContentSchema = z.object({
  headline: z.string().trim().min(10, "Headline is too short").max(200, "Headline must be at most 200 characters"),
  summary: z
    .string()
    .trim()
    .max(1200, "Summary is too long")
    .refine((s) => countWords(s) >= 20 && countWords(s) <= 100, "Aim for 50–70 words (20–100 allowed)"),
  expandedSummary: z.string().trim().max(4000, "Expanded summary is too long"),
  imageUrl: z.union([z.literal(""), httpUrl, z.string().regex(/^\/[\w\-./]+$/, "Use a full URL or a /path")]),
  primaryCategory: slug,
  otherCategories: z.array(slug).max(7),
  tags: z.array(z.string().trim().min(1).max(40)).max(8, "At most 8 tags"),
  importance: z.coerce.number().int().min(1, "Use a number from 1 to 10").max(10, "Use a number from 1 to 10"),
});

export const adminPostSchema = postContentSchema.extend({
  sources: z
    .array(z.object({ name: z.string().trim().min(1, "Source name is required").max(120), url: httpUrl, title: z.string().trim().max(300) }))
    .min(1, "Add at least one source"),
});

export const reviewerNotesSchema = z.string().trim().max(2000, "Notes must be at most 2000 characters");

export const postStatusSchema = z.enum(["published", "unpublished"]);

export type PostContentInput = z.infer<typeof postContentSchema>;
export type AdminPostInput = z.infer<typeof adminPostSchema>;
