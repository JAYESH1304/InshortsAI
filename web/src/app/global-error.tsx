"use client";

// Last resort: replaces the root layout when the layout itself fails, so it brings
// its own <html>, <body> and styles.
import { ErrorMessage } from "@/components/error-message";

import "./globals.css";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>Something went wrong | InshortsAI</title>
        <ErrorMessage error={error} retry={retry} />
      </body>
    </html>
  );
}
