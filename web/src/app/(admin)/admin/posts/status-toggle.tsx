"use client";

import { useActionState } from "react";

import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";

type Action = (prev: FormState) => Promise<FormState>;

export function StatusToggle({ action: toggle, published, headline }: { action: Action; published: boolean; headline: string }) {
  const [state, action] = useActionState(toggle, initialFormState);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <SubmitButton
        variant="secondary"
        pendingText={published ? "Unpublishing…" : "Publishing…"}
        aria-label={`${published ? "Unpublish" : "Publish"}: ${headline}`}
      >
        {published ? "Unpublish" : "Publish"}
      </SubmitButton>
      {state.status === "error" ? (
        <p role="alert" className="text-xs text-red-600">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
