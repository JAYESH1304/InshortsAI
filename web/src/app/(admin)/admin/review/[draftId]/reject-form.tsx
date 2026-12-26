"use client";

import { useActionState } from "react";

import { textareaClass } from "@/components/admin/post-fields";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

// Behind a disclosure so a stray tap can't reject a story.
export function RejectForm({ action: reject }: { action: Action }) {
  const [state, action] = useActionState(reject, initialFormState);
  const error = state.fieldErrors?.rejectNotes?.[0];

  return (
    <details open={state.status === "error"} className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <summary className="cursor-pointer text-sm font-medium text-red-700 dark:text-red-400">Reject this story…</summary>
      <form action={action} className="mt-3 flex flex-col gap-3" aria-label="Reject">
        {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
        <label htmlFor="rejectNotes" className="text-sm font-medium">
          Reason <span className="font-normal text-zinc-500">(optional, internal)</span>
        </label>
        <textarea
          id="rejectNotes"
          name="rejectNotes"
          rows={2}
          placeholder="e.g. Not an AI development, duplicate, unreliable source"
          defaultValue={state.values?.rejectNotes}
          className={textareaClass}
        />
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <SubmitButton variant="secondary" pendingText="Rejecting…" className="text-red-700 dark:text-red-400">
          Reject story
        </SubmitButton>
      </form>
    </details>
  );
}
