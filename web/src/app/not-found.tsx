import Link from "next/link";

import { Brand } from "@/components/brand";
import { buttonClasses } from "@/components/ui/button-styles";

export default function NotFound() {
  return (
    <div className="flex flex-1 flex-col items-center px-5 py-10 sm:justify-center sm:py-16">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">We couldn&apos;t find that</h1>
          <p className="mt-2 text-sm leading-6 text-zinc-500">
            The story may have been removed, or the link may be incomplete.
          </p>
        </div>
        <Link href="/" className={`${buttonClasses.base} ${buttonClasses.primary}`}>
          Go to your feed
        </Link>
      </div>
    </div>
  );
}
