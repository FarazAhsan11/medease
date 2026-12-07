import { HouseIcon } from "lucide-react";

import type { CollectionArea } from "@/features/lab-booking/lib/lab-bookings";
import { formatFee } from "@/lib/format";

type HomeCollectionSummaryProps = {
  areas: CollectionArea[];
  freeAbove: number | null;
};

// The cities a lab collects in, with the fee for each.
export function HomeCollectionSummary({
  areas,
  freeAbove,
}: HomeCollectionSummaryProps) {
  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <HouseIcon className="size-4" aria-hidden />
        Home collection
      </h2>
      {areas.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Not offered by this lab right now.
        </p>
      ) : (
        <>
          <ul className="mt-2 grid gap-1.5 text-sm">
            {areas.map((area) => (
              <li key={area.city}>
                <div className="flex justify-between gap-3">
                  <span>{area.city}</span>
                  <span className="text-muted-foreground">
                    {area.fee === 0 ? "Free" : formatFee(area.fee)}
                  </span>
                </div>
                {area.note && (
                  <p className="text-xs text-muted-foreground">{area.note}</p>
                )}
              </li>
            ))}
          </ul>
          {freeAbove !== null && (
            <p className="mt-2 text-xs text-muted-foreground">
              Free on orders of {formatFee(freeAbove)} or more.
            </p>
          )}
        </>
      )}
    </div>
  );
}
