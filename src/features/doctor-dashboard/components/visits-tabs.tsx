import { CalendarXIcon } from "lucide-react";
import Link from "next/link";

import { CursorPager } from "@/components/shared/cursor-pager";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkTabs } from "@/components/shared/link-tabs";
import { buttonVariants } from "@/components/ui/button";
import { doctorRoutes } from "@/config/routes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { VisitsTable } from "@/features/doctor-dashboard/components/visits-table";
import type { VisitDetails } from "@/features/doctor-dashboard/data/visit-details";
import type {
  DoctorCounts,
  DoctorView,
} from "@/features/doctor-dashboard/lib/practice";
import { toCursor } from "@/lib/keyset-cursor";

type VisitsTabsProps = {
  view: DoctorView;
  counts: DoctorCounts;
  // One page of the chosen tab.
  appointments: Appointment[];
  details: VisitDetails;
  // Whether there's another page after this one.
  more: boolean;
  // Whether this page started from a cursor.
  paged: boolean;
};

const tabs: { value: DoctorView; label: string; empty: string }[] = [
  {
    value: "upcoming",
    label: "Upcoming",
    empty: "No upcoming appointments. New bookings will appear here.",
  },
  {
    value: "needsOutcome",
    label: "Needs outcome",
    empty:
      "You're all caught up. Past appointments you haven't marked appear here.",
  },
  {
    value: "past",
    label: "Past",
    empty: "Completed and no-show appointments will appear here.",
  },
  {
    value: "cancelled",
    label: "Cancelled",
    empty: "Appointments cancelled by you or your patients appear here.",
  },
];

const viewParam: Record<DoctorView, string | null> = {
  upcoming: null,
  needsOutcome: "needs-outcome",
  past: "past",
  cancelled: "cancelled",
};

export const visitsHref = (view: DoctorView, after?: string) => {
  const search = new URLSearchParams();
  const param = viewParam[view];
  if (param) search.set("view", param);
  if (after) search.set("after", after);
  const query = search.toString();
  return query
    ? `${doctorRoutes.appointments}?${query}`
    : doctorRoutes.appointments;
};

export const parseVisitsView = (value: string | undefined): DoctorView =>
  tabs.find((tab) => viewParam[tab.value] === value)?.value ?? "upcoming";

export function VisitsTabs({
  view,
  counts,
  appointments,
  details,
  more,
  paged,
}: VisitsTabsProps) {
  const tab = tabs.find((item) => item.value === view)!;
  const last = appointments.at(-1);

  return (
    <div className="grid gap-4">
      <LinkTabs
        label="Appointments"
        tabs={tabs.map((item) => ({
          label: item.label,
          href: visitsHref(item.value),
          current: item.value === view,
          count: counts[item.value],
        }))}
      />
      {appointments.length > 0 ? (
        <>
          <VisitsTable visits={appointments} {...details} />
          <CursorPager
            label="More appointments"
            startHref={visitsHref(view)}
            nextHref={
              more && last
                ? visitsHref(view, toCursor(last.startsAt, last.id))
                : null
            }
            nextLabel={view === "upcoming" ? "Later" : "Earlier"}
            paged={paged}
          />
        </>
      ) : (
        <EmptyState
          icon={CalendarXIcon}
          title={
            paged
              ? "No more appointments"
              : `No ${tab.label.toLowerCase()} appointments`
          }
          description={tab.empty}
          action={
            paged && (
              <Link
                href={visitsHref(view)}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Back to the start
              </Link>
            )
          }
        />
      )}
    </div>
  );
}
