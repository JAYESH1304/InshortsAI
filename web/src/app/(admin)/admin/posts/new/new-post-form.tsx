"use client";

import { useActionState } from "react";

import { PostFields } from "@/components/admin/post-fields";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import type { CategoryRef } from "@/lib/feed/types";
import { initialFormState } from "@/lib/forms";

import { createSamplePost } from "./actions";

const SOURCE_ROWS = 3;

export function NewPostForm({ categories }: { categories: CategoryRef[] }) {
  const [state, action] = useActionState(createSamplePost, initialFormState);
  const errors = state.fieldErrors ?? {};
  const sourceError = Object.entries(errors).find(([k]) => k.startsWith("sources"))?.[1]?.[0];

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}

      <PostFields categories={categories} values={state.values ?? {}} errors={errors} />

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1.5 text-sm font-medium">Sources (at least one)</legend>
        {Array.from({ length: SOURCE_ROWS }, (_, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-xl border border-zinc-200 p-3 sm:grid-cols-2 dark:border-zinc-800">
            <Field label={`Source ${i + 1} name`} name={`sourceName${i}`} placeholder="Publisher" defaultValue={state.values?.[`sourceName${i}`]} />
            <Field label={`Source ${i + 1} URL`} name={`sourceUrl${i}`} placeholder="https://…" defaultValue={state.values?.[`sourceUrl${i}`]} />
            <div className="sm:col-span-2">
              <Field label={`Source ${i + 1} article title (optional)`} name={`sourceTitle${i}`} defaultValue={state.values?.[`sourceTitle${i}`]} />
            </div>
          </div>
        ))}
        {sourceError ? <p className="text-sm text-red-600">{sourceError}</p> : null}
      </fieldset>

      <SubmitButton pendingText="Publishing…">Publish post</SubmitButton>
    </form>
  );
}
