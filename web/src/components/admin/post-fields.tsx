"use client";

import { useState } from "react";

import { Field } from "@/components/ui/field";
import type { CategoryRef } from "@/lib/feed/types";

export const textareaClass =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

export type PostFieldValues = {
  headline: string;
  summary: string;
  expandedSummary: string;
  imageUrl: string;
  tags: string;
  importance: string;
  primaryCategory: string;
  /** Comma-separated slugs. */
  otherCategories: string;
};

/**
 * Post content fields shared by the "new sample post", "approve draft" and
 * "edit post" forms. Uncontrolled inputs: `values` are the defaults, and the
 * server action echoes typed values back on validation errors (React resets
 * the form to its defaults after every submission).
 */
export function PostFields({
  categories,
  values,
  errors = {},
  imageHint,
}: {
  categories: CategoryRef[];
  values: Partial<PostFieldValues>;
  errors?: Record<string, string[] | undefined>;
  imageHint?: string;
}) {
  const others = new Set((values.otherCategories ?? "").split(",").filter(Boolean));

  return (
    <>
      {/* A textarea so long headlines stay fully visible while fact-checking; line breaks are removed on save. */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="headline" className="text-sm font-medium">
          Headline
        </label>
        <textarea
          id="headline"
          name="headline"
          rows={2}
          required
          defaultValue={values.headline}
          aria-invalid={errors.headline ? true : undefined}
          aria-describedby={errors.headline ? "headline-error" : undefined}
          className={`${textareaClass} resize-none font-medium ${errors.headline ? "border-red-500" : ""}`}
        />
        {errors.headline ? (
          <p id="headline-error" className="text-sm text-red-600">
            {errors.headline[0]}
          </p>
        ) : null}
      </div>

      {/* Keyed so the word count restarts from the new default after a submission. */}
      <SummaryField key={values.summary ?? ""} defaultValue={values.summary ?? ""} error={errors.summary?.[0]} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="expandedSummary" className="text-sm font-medium">
          Longer explanation <span className="font-normal text-zinc-500">(optional, shown on the post page)</span>
        </label>
        <textarea
          id="expandedSummary"
          name="expandedSummary"
          rows={5}
          defaultValue={values.expandedSummary}
          className={textareaClass}
        />
        {errors.expandedSummary ? <p className="text-sm text-red-600">{errors.expandedSummary[0]}</p> : null}
      </div>

      <Field
        label="Image URL (optional)"
        name="imageUrl"
        placeholder="https://…"
        defaultValue={values.imageUrl}
        errors={errors.imageUrl}
        hint={imageHint}
      />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="primaryCategory" className="text-sm font-medium">
          Primary category
        </label>
        <select
          id="primaryCategory"
          name="primaryCategory"
          defaultValue={values.primaryCategory || categories[0]?.slug}
          className="h-11 rounded-lg border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-900"
        >
          {categories.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
        {errors.primaryCategory ? <p className="text-sm text-red-600">Choose a primary category</p> : null}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Other categories (optional)</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {categories.map((c) => (
            <label key={c.slug} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="otherCategories"
                value={c.slug}
                defaultChecked={others.has(c.slug)}
                className="size-4 accent-zinc-900"
              />
              {c.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
        <Field
          label="Tags (comma separated)"
          name="tags"
          placeholder="LLMs, Open source"
          defaultValue={values.tags}
          errors={errors.tags}
        />
        <Field
          label="Importance (1–10)"
          name="importance"
          type="number"
          min={1}
          max={10}
          defaultValue={values.importance || "5"}
          errors={errors.importance}
        />
      </div>
    </>
  );
}

function SummaryField({ defaultValue, error }: { defaultValue: string; error?: string }) {
  const [text, setText] = useState(defaultValue);
  const words = text.trim().split(/\s+/).filter(Boolean).length;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="summary" className="text-sm font-medium">
        Summary
      </label>
      <textarea
        id="summary"
        name="summary"
        rows={6}
        defaultValue={defaultValue}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby="summary-hint"
        className={textareaClass}
      />
      <p id="summary-hint" className={`text-sm ${error ? "text-red-600" : "text-zinc-500"}`}>
        {error ?? `${words} words · aim for 50–70`}
      </p>
    </div>
  );
}
