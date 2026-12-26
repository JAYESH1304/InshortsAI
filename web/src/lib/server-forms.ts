// Server-side helpers for server actions and route handlers.
import "server-only";

import { z } from "zod";

import type { FormState } from "./forms";

export function validationError(error: z.ZodError, values?: Record<string, string>): FormState {
  return {
    status: "error",
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[] | undefined>,
    values,
  };
}

export function str(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}

/** Log a failure as one JSON line (Vercel / server logs). Never pass passwords or tokens. */
export function logError(event: string, detail: Record<string, unknown>) {
  console.error(JSON.stringify({ level: "error", event, ...detail }));
}

/** Expected-but-notable outcomes (expired links, rate limits). */
export function logWarn(event: string, detail: Record<string, unknown>) {
  console.warn(JSON.stringify({ level: "warn", event, ...detail }));
}
