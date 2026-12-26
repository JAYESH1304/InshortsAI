"use client";

import { useActionState } from "react";

import { PostFields, type PostFieldValues } from "@/components/admin/post-fields";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/submit-button";
import type { CategoryRef } from "@/lib/feed/types";
import { initialFormState, type FormState } from "@/lib/forms";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

export function EditPostForm({
  action: save,
  categories,
  current,
}: {
  action: Action;
  categories: CategoryRef[];
  current: PostFieldValues;
}) {
  const [state, action] = useActionState(save, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-5" noValidate aria-label="Edit post">
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <PostFields categories={categories} values={state.values ?? current} errors={state.fieldErrors ?? {}} />
      <SubmitButton pendingText="Saving…">Save changes</SubmitButton>
    </form>
  );
}
