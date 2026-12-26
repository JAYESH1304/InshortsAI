"use client";

import { useActionState } from "react";

import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/forms";
import { PASSWORD_RULES } from "@/lib/validation/messages";

import { resendConfirmation, signup } from "../actions";

export function SignupForm({ next }: { next: string }) {
  const [state, action] = useActionState(signup, initialFormState);
  const [resendState, resendAction] = useActionState(resendConfirmation, initialFormState);

  if (state.status === "success") {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="success">
          <p className="font-medium">Check your email</p>
          <p className="mt-1">{state.message}</p>
        </Alert>
        <form action={resendAction} className="flex flex-col gap-2">
          <input type="hidden" name="email" value={state.values?.email ?? ""} />
          <SubmitButton variant="secondary" pendingText="Sending…">
            Resend email
          </SubmitButton>
          {resendState.message ? (
            <Alert tone={resendState.status === "error" ? "error" : "success"}>
              {resendState.message}
            </Alert>
          ) : null}
        </form>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="next" value={next} />
      {state.status === "error" && state.message ? (
        <Alert tone="error">{state.message}</Alert>
      ) : null}
      <Field
        label="Name"
        name="displayName"
        autoComplete="name"
        required
        maxLength={80}
        defaultValue={state.values?.displayName}
        errors={state.fieldErrors?.displayName}
      />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={state.values?.email}
        errors={state.fieldErrors?.email}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint={PASSWORD_RULES}
        errors={state.fieldErrors?.password}
      />
      <SubmitButton pendingText="Creating account…">Create account</SubmitButton>
    </form>
  );
}
