export default function Loading() {
  return (
    <div aria-busy className="flex flex-col gap-4">
      <div className="h-7 w-40 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
      <div className="h-11 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-900" />
      <div className="h-11 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-900" />
    </div>
  );
}
