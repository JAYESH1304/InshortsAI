"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";

export type CategoryOption = {
  id: string;
  name: string;
  description: string | null;
};

type Props = {
  categories: CategoryOption[];
  selectedIds: string[];
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  /** Extra hidden fields (e.g. mode, next). */
  hidden?: Record<string, string>;
};

export function InterestPicker({ categories, selectedIds, action, submitLabel, hidden }: Props) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(selectedIds));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const error = state.fieldErrors?.categoryIds?.[0] ?? (state.status === "error" ? state.message : undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <fieldset className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <legend className="sr-only">Interests</legend>
        {categories.map((c) => {
          const checked = selected.has(c.id);
          return (
            <label
              key={c.id}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                checked
                  ? "border-zinc-900 bg-zinc-900/[0.03] dark:border-zinc-100 dark:bg-zinc-100/[0.06]"
                  : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
              }`}
            >
              <input
                type="checkbox"
                name="categoryIds"
                value={c.id}
                checked={checked}
                onChange={() => toggle(c.id)}
                className="mt-0.5 size-4 accent-zinc-900 dark:accent-zinc-100"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{c.name}</span>
                {c.description ? (
                  <span className="text-xs leading-5 text-zinc-500">{c.description}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </fieldset>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {state.status === "success" && state.message ? (
        <Alert tone="success">{state.message}</Alert>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-zinc-500" aria-live="polite">
          {selected.size === 0 ? "Pick at least one" : `${selected.size} selected`}
        </p>
        <SubmitButton disabled={selected.size === 0} pendingText="Saving…">
          {submitLabel}
        </SubmitButton>
      </div>
    </form>
  );
}
