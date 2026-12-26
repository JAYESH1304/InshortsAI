"use client";

import { useActionState } from "react";

import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";

type Action = (prev: FormState) => Promise<FormState>;

export function DismissNewSources({ action: dismiss }: { action: Action }) {
  const [state, action] = useActionState(dismiss, initialFormState);
  return (
    <form action={action} className="mt-3 flex flex-col items-start gap-1">
      <SubmitButton variant="secondary" pendingText="Saving…">
        Mark as seen
      </SubmitButton>
      {state.status === "error" ? (
        <p role="alert" className="text-xs text-red-600">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
