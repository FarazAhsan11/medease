import { FlaskConicalIcon, MapPinIcon, PhoneIcon } from "lucide-react";
import Link from "next/link";

import { IconTile } from "@/components/shared/icon-tile";
import { publicRoutes } from "@/config/routes";
import { HomeCollectionSummary } from "@/features/lab-booking/components/home-collection-summary";
import type { BookingLab } from "@/features/lab-booking/data/booking-options";
import type { CollectionArea } from "@/features/lab-booking/lib/lab-bookings";
import { telHref } from "@/lib/format";
import { formatPhone } from "@/lib/phone";

type BookingLabCardProps = {
  lab: BookingLab;
  areas: CollectionArea[];
  freeAbove: number | null;
};

// The lab being booked, beside the booking form.
export function BookingLabCard({ lab, areas, freeAbove }: BookingLabCardProps) {
  return (
    <aside className="h-fit space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex items-start gap-3">
        <IconTile icon={FlaskConicalIcon} />
        <div className="min-w-0">
          <h1 className="text-base font-semibold break-words">{lab.name}</h1>
          <p className="text-xs text-muted-foreground">Verified lab</p>
        </div>
      </div>
      <ul className="grid gap-2 text-sm text-muted-foreground">
        <li className="flex items-start gap-2">
          <MapPinIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <Link
            href={publicRoutes.lab(lab.id)}
            className="text-primary hover:underline"
          >
            Branches, hours and accreditations
          </Link>
        </li>
        <li className="flex items-center gap-2">
          <PhoneIcon className="size-4 shrink-0" aria-hidden />
          <a href={telHref(lab.phone)} className="hover:underline">
            {formatPhone(lab.phone)}
          </a>
        </li>
      </ul>
      <div className="border-t pt-4">
        <HomeCollectionSummary areas={areas} freeAbove={freeAbove} />
      </div>
    </aside>
  );
}
