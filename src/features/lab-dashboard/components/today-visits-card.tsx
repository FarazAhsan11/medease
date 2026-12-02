import { PanelCard } from "@/components/shared/panel-card";
import { PanelLink } from "@/components/shared/panel-link";
import { labRoutes } from "@/config/routes";
import { DayVisitsGroup } from "@/features/lab-dashboard/components/day-visits-group";
import type { LabDayCount } from "@/features/lab-dashboard/data/lab-overview";
import { summariseDay } from "@/features/lab-dashboard/lib/lab-overview";

type TodayVisitsCardProps = {
  counts: LabDayCount[];
  // Collectors see only the home visits given to them.
  ownHomeVisits: boolean;
  // Whether this member can open the collector's day view.
  collects: boolean;
};

// Today's lab visits and home collections by status (LAB-09).
export function TodayVisitsCard({
  counts,
  ownHomeVisits,
  collects,
}: TodayVisitsCardProps) {
  const lab = summariseDay(counts, "lab");
  const home = summariseDay(counts, "home");

  return (
    <PanelCard
      title="Today's visits"
      description={`${lab.total + home.total} booked, ${lab.collected + home.collected} collected`}
      action={<PanelLink href={labRoutes.bookings}>All bookings</PanelLink>}
    >
      <div className="grid divide-y">
        <DayVisitsGroup title="At the lab" summary={lab} />
        <DayVisitsGroup
          title={ownHomeVisits ? "Your home visits" : "Home collection"}
          summary={home}
          href={collects ? labRoutes.collections : undefined}
        />
      </div>
    </PanelCard>
  );
}
