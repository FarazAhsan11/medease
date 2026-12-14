import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

type CursorPagerProps = {
  label: string;
  // The list's first page.
  startHref: string;
  // The next page, when there is one.
  nextHref: string | null;
  nextLabel: string;
  // Whether this page started from a cursor.
  paged: boolean;
};

// Links for a list read one page at a time: back to the start, and onward.
export function CursorPager({
  label,
  startHref,
  nextHref,
  nextLabel,
  paged,
}: CursorPagerProps) {
  if (!nextHref && !paged) return null;

  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-between gap-2"
    >
      {paged ? (
        <Link
          href={startHref}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Back to the start
        </Link>
      ) : (
        <span />
      )}
      {nextHref && (
        <Link
          href={nextHref}
          className={buttonVariants({
            variant: "outline",
            size: "sm",
            className: "gap-1",
          })}
        >
          {nextLabel}
          <ChevronRightIcon aria-hidden />
        </Link>
      )}
    </nav>
  );
}
