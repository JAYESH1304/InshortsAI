"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

const utc = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

const local = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

/**
 * Full date and time for fact-checking. The server renders UTC (stable, no
 * hydration mismatch), and the browser switches to the reviewer's time zone.
 */
export function DateTime({ iso, className }: { iso: string | null; className?: string }) {
  const isClient = useSyncExternalStore(noop, () => true, () => false);
  if (!iso) return <span className={className}>Unknown date</span>;
  const date = new Date(iso);
  return (
    <time dateTime={iso} className={className}>
      {(isClient ? local : utc).format(date)}
    </time>
  );
}
