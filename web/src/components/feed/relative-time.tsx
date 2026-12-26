"use client";

import { useSyncExternalStore } from "react";

// One shared clock for every timestamp on the page, ticking once a minute.
// The server render shows a stable absolute date (no hydration mismatch);
// the browser then switches to "3h ago".
let now = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(cb: () => void) {
  listeners.add(cb);
  timer ??= setInterval(() => {
    now = Date.now();
    listeners.forEach((l) => l());
  }, 60_000);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function getSnapshot() {
  if (!now) now = Date.now();
  return now;
}

const getServerSnapshot = () => null;

const absolute = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function formatRelative(iso: string, nowMs: number): string {
  const diff = Math.max(0, nowMs - Date.parse(iso));
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return absolute.format(new Date(iso));
}

export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const nowMs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const text = nowMs === null ? absolute.format(new Date(iso)) : formatRelative(iso, nowMs);
  return (
    <time dateTime={iso} title={new Date(iso).toUTCString()} className={className}>
      {text}
    </time>
  );
}
