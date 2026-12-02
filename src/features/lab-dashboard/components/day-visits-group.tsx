import { PanelLink } from "@/components/shared/panel-link";
import { Progress } from "@/components/ui/progress";
import { LabBookingStatusBadge } from "@/features/lab-booking/components/lab-booking-status-badge";
import type { DaySummary } from "@/features/lab-dashboard/lib/lab-overview";

type DayVisitsGroupProps = {
  title: string;
  summary: DaySummary;
  href?: string;
};

// One kind of visit on the day: how many are collected, and each status.
export function DayVisitsGroup({ title, summary, href }: DayVisitsGroupProps) {
  const { total, collected, statuses } = summary;

  return (
    <section className="grid gap-3 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {href && <PanelLink href={href}>Open the day</PanelLink>}
      </div>
      {statuses.length === 0 ? (
        <p className="text-sm text-muted-foreground">No visits today.</p>
      ) : (
        <>
          {total > 0 && (
            <div className="grid gap-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Collected</span>
                <span>
                  {collected} of {total}
                </span>
              </div>
              <Progress
                value={(collected / total) * 100}
                aria-label={`${title}: ${collected} of ${total} collected`}
              />
            </div>
          )}
          <ul className="flex flex-wrap gap-2">
            {statuses.map(({ status, count }) => (
              <li key={status} className="flex items-center gap-1.5 text-sm">
                <LabBookingStatusBadge status={status} />
                <span className="font-medium">{count}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
