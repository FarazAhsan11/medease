import {
  AlarmClockIcon,
  ClipboardListIcon,
  FileSignatureIcon,
  MicroscopeIcon,
} from "lucide-react";

import type { Stat } from "@/components/shared/stat-card";
import { labRoutes } from "@/config/routes";
import type {
  LabCollection,
  LabDayCount,
  LabOverview,
} from "@/features/lab-dashboard/data/lab-overview";
import {
  LAB_TIMEZONE,
  type LabBookingStatus,
} from "@/features/lab-booking/lib/lab-bookings";
import { formatDateTime } from "@/lib/datetime";

// Statuses that mean the day's sample is still to be taken, and those that
// mean it was taken. Cancelled visits count apart.
const toCollectStatuses: readonly LabBookingStatus[] = [
  "booked",
  "recollection_needed",
];
const collectedStatuses: readonly LabBookingStatus[] = [
  "sample_collected",
  "processing",
  "report_ready",
];

export type DaySummary = {
  total: number;
  toCollect: number;
  collected: number;
  cancelled: number;
  // The day's statuses, cancelled last, for the badges.
  statuses: { status: LabBookingStatus; count: number }[];
};

const statusOrder: readonly LabBookingStatus[] = [
  "booked",
  "recollection_needed",
  "sample_collected",
  "processing",
  "report_ready",
  "cancelled",
];

export function summariseDay(
  counts: LabDayCount[],
  collection?: LabCollection,
): DaySummary {
  const rows = collection
    ? counts.filter((row) => row.collection === collection)
    : counts;
  const sum = (statuses: readonly LabBookingStatus[]) =>
    rows
      .filter((row) => statuses.includes(row.status))
      .reduce((total, row) => total + row.count, 0);
  const toCollect = sum(toCollectStatuses);
  const collected = sum(collectedStatuses);

  return {
    total: toCollect + collected,
    toCollect,
    collected,
    cancelled: sum(["cancelled"]),
    statuses: statusOrder
      .map((status) => ({ status, count: sum([status]) }))
      .filter((entry) => entry.count > 0),
  };
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

// The overview's figures. Overdue (LAB-19) is null for members who don't see
// every booking.
export function overviewStats(overview: LabOverview): Stat[] {
  const { overdue } = overview;
  const today = summariseDay(overview.day);
  const stats: Stat[] = [
    {
      label: "Visits today",
      value: String(today.total),
      hint:
        today.total === 0
          ? "None booked for today"
          : today.toCollect > 0
            ? `${today.toCollect} still to collect`
            : "Every sample is collected",
      icon: ClipboardListIcon,
      href: labRoutes.bookings,
    },
    {
      label: "To collect",
      value: String(overview.toCollect),
      hint:
        overview.recollectionNeeded > 0
          ? `${plural(overview.recollectionNeeded, "needs", "need")} a new sample`
          : "Booked visits on any day",
      icon: AlarmClockIcon,
      href: labRoutes.bookings,
    },
    {
      label: "In the lab",
      value: String(overview.inLab),
      hint:
        overdue !== null && overdue > 0
          ? `${overdue} past the promised time`
          : "Collected, waiting for a report",
      icon: MicroscopeIcon,
      href: labRoutes.bookingsInLab,
    },
  ];

  if (overview.toSign !== null) {
    stats.push({
      label: "Waiting for sign-off",
      value: String(overview.toSign),
      hint: overview.oldestToSignAt
        ? `Oldest uploaded ${formatDateTime(overview.oldestToSignAt, LAB_TIMEZONE)}`
        : "No reports waiting",
      icon: FileSignatureIcon,
      href: labRoutes.reports,
    });
  }
  return stats;
}

export type AttentionItem = {
  label: string;
  href: string;
};

// What someone should act on now, most urgent first. Only what this member
// can act on is listed.
export function attentionItems(
  overview: LabOverview,
  signs: boolean,
): AttentionItem[] {
  const { overdue } = overview;
  const items: (AttentionItem | false)[] = [
    overdue !== null &&
      overdue > 0 && {
        label: `${plural(overdue, "sample")} past the promised report time`,
        href: labRoutes.bookingsInLab,
      },
    overview.recollectionNeeded > 0 && {
      label: `${plural(overview.recollectionNeeded, "booking")} waiting for a new sample`,
      href: labRoutes.bookings,
    },
    overview.unassigned !== null &&
      overview.unassigned > 0 && {
        label: `${plural(overview.unassigned, "home visit")} today with no collector`,
        href: labRoutes.bookings,
      },
    signs &&
      overview.toSign !== null &&
      overview.toSign > 0 && {
        label: `${plural(overview.toSign, "report")} waiting for sign-off`,
        href: labRoutes.reports,
      },
  ];
  return items.filter((item): item is AttentionItem => item !== false);
}
