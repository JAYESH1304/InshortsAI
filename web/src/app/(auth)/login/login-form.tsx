"use client";

import Link from "next/link";
import { useActionState } from "react";

import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/forms";

import { login, resendConfirmation } from "../actions";

export function LoginForm({ next, canResetPassword }: { next: string; canResetPassword: boolean }) {
  const [state, action] = useActionState(login, initialFormState);
  const [resendState, resendAction] = useActionState(resendConfirmation, initialFormState);

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="next" value={next} />
        {state.status === "error" && state.message ? (
          <Alert tone="error">{state.message}</Alert>
        ) : null}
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
          autoComplete="current-password"
          required
          errors={state.fieldErrors?.password}
        />
        {canResetPassword ? (
          <div className="-mt-1 text-right">
            <Link href="/forgot-password" className="text-sm text-zinc-500 underline">
              Forgot password?
            </Link>
          </div>
        ) : null}
        <SubmitButton pendingText="Logging in…">Log in</SubmitButton>
      </form>

      {state.flags?.needsConfirmation && canResetPassword ? (
        <form action={resendAction} className="flex flex-col gap-2">
          <input type="hidden" name="email" value={state.values?.email ?? ""} />
          <SubmitButton variant="secondary" pendingText="Sending…">
            Resend confirmation email
          </SubmitButton>
          {resendState.message ? (
            <Alert tone={resendState.status === "error" ? "error" : "success"}>
              {resendState.message}
            </Alert>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
