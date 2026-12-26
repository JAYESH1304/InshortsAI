// Client-safe form types and helpers (no zod / server imports).

/** State returned by server actions to forms using useActionState. */
export type FormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Non-secret values echoed back so the form keeps what the user typed. */
  values?: Record<string, string>;
  /** Extra flags for specific forms (e.g. show a "resend email" button). */
  flags?: Record<string, boolean | string>;
};

export const initialFormState: FormState = { status: "idle" };
