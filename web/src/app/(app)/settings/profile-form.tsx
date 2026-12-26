"use client";

import { useActionState } from "react";

import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/forms";

import { updateProfile } from "../actions";

export function ProfileForm({ email, displayName }: { email: string; displayName: string }) {
  const [state, action] = useActionState(updateProfile, initialFormState);

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <Field label="Email" name="email" type="email" value={email} readOnly disabled />
      <Field
        label="Name"
        name="displayName"
        autoComplete="name"
        maxLength={80}
        defaultValue={state.values?.displayName ?? displayName}
        errors={state.fieldErrors?.displayName}
      />
      {state.message ? (
        <Alert tone={state.status === "error" ? "error" : "success"}>{state.message}</Alert>
      ) : null}
      <div>
        <SubmitButton variant="secondary" pendingText="Saving…">
          Save profile
        </SubmitButton>
      </div>
    </form>
  );
}
