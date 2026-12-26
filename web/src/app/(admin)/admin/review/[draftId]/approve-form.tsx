"use client";

import { useActionState } from "react";

import { PostFields, textareaClass, type PostFieldValues } from "@/components/admin/post-fields";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/submit-button";
import type { CategoryRef } from "@/lib/feed/types";
import { initialFormState, type FormState } from "@/lib/forms";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

export function ApproveForm({
  action: approve,
  categories,
  generated,
}: {
  action: Action;
  categories: CategoryRef[];
  generated: PostFieldValues;
}) {
  const [state, action] = useActionState(approve, initialFormState);
  const values = state.values ?? generated;
  const errors = state.fieldErrors ?? {};
  const hasFieldErrors = Object.values(errors).some((e) => e?.length);

  return (
    <form action={action} className="flex flex-col gap-5" noValidate aria-label="Edit and approve">
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      {hasFieldErrors ? <Alert tone="error">Fix the highlighted fields before publishing.</Alert> : null}

      <PostFields
        categories={categories}
        values={values}
        errors={errors}
        imageHint="Leave blank to use the source article's image, if it has one."
      />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="reviewerNotes" className="text-sm font-medium">
          Reviewer notes <span className="font-normal text-zinc-500">(optional, internal)</span>
        </label>
        <textarea
          id="reviewerNotes"
          name="reviewerNotes"
          rows={2}
          defaultValue={state.values?.reviewerNotes}
          className={textareaClass}
        />
        {errors.reviewerNotes ? <p className="text-sm text-red-600">{errors.reviewerNotes[0]}</p> : null}
      </div>

      <SubmitButton pendingText="Publishing…">Approve and publish</SubmitButton>
      <p className="-mt-3 text-xs text-zinc-500">
        Publishes the text above to every user&apos;s feed. Sources come from the articles that were sent to the model.
      </p>
    </form>
  );
}
