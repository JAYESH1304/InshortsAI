"use client";

import { useEffect } from "react";

import { buttonClasses } from "@/components/ui/button-styles";

/**
 * Shared body of the error pages. Never shows the error text: for server errors
 * Next.js replaces it with a generic message plus a digest that matches the server log.
 */
export function ErrorMessage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-5 px-5 py-16 text-center">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-500">
          It&apos;s a problem on our side. Please try again in a moment.
        </p>
        {digest && <p className="mt-2 text-xs text-zinc-500">Reference: {digest}</p>}
      </div>
      <button type="button" onClick={retry} className={`${buttonClasses.base} ${buttonClasses.primary}`}>
        Try again
      </button>
    </div>
  );
}
