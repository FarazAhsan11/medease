import { ClockIcon, HouseIcon, PackageIcon } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { patientRoutes } from "@/config/routes";
import { formatTurnaround } from "@/features/lab-catalog/lib/lab-catalog";
import type { BookableItem } from "@/features/lab-booking/lib/lab-bookings";
import { formatFee } from "@/lib/format";

type LabPriceListProps = {
  labId: string;
  items: BookableItem[];
};

// A lab's packages and tests with prices. Guests are sent to log in first.
export function LabPriceList({ labId, items }: LabPriceListProps) {
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {items.map((item) => (
        <li
          key={item.key}
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
        >
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-medium break-words">
              {item.kind === "package" && (
                <PackageIcon
                  className="size-4 shrink-0 text-primary"
                  aria-label="Package"
                />
              )}
              {item.name}
            </p>
            {item.kind === "package" && (
              <p className="text-xs break-words text-muted-foreground">
                {item.testNames.join(", ")}
              </p>
            )}
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <ClockIcon className="size-3.5" aria-hidden />
                Results in {formatTurnaround(item.turnaroundHours)}
              </span>
              {item.homeCollection && (
                <span className="flex items-center gap-1">
                  <HouseIcon className="size-3.5" aria-hidden />
                  Home collection
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <p className="text-sm font-semibold">{formatFee(item.price)}</p>
            <Link
              href={patientRoutes.bookLab(
                labId,
                item.kind === "package"
                  ? { package: item.id }
                  : { test: item.id },
              )}
              className={buttonVariants({
                size: "sm",
                variant: "outline",
                className: "px-4",
              })}
              aria-label={`Book ${item.name}`}
            >
              Book
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}
