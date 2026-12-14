import {
  CalendarClockIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  FlaskConicalIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import type { Stat } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { VerificationBanner } from "@/components/shared/verification-banner";
import { buttonVariants } from "@/components/ui/button";
import { doctorRoutes } from "@/config/routes";
import { isActive } from "@/features/appointments/lib/appointments";
import { AppointmentsPanel } from "@/features/doctor-dashboard/components/appointments-panel";
import { visitsHref } from "@/features/doctor-dashboard/components/visits-tabs";
import {
  countDoctorAppointments,
  getDoctorAppointmentsPage,
} from "@/features/doctor-dashboard/data/doctor-lists";
import { getVisitDetails } from "@/features/doctor-dashboard/data/visit-details";
import { getDoctorVerification } from "@/features/doctor-verification/data/verification";
import { doctorBannerText } from "@/features/doctor-verification/lib/verification";
import {
  RECENT_MESSAGES_SHOWN,
  RecentMessagesCard,
} from "@/features/messaging/components/recent-messages-card";
import { listConversations } from "@/features/messaging/data/messaging";
import { countResultsToReview } from "@/features/lab-orders/data/lab-orders";
import { requireRole } from "@/lib/auth/session";
import { formatTime } from "@/lib/datetime";

export default async function DoctorOverviewPage() {
  const user = await requireRole("doctor");
  const [today, next, counts, verification, conversations, toReview] =
    await Promise.all([
      // The whole day: 10-minute slots make at most 144 bookings.
      getDoctorAppointmentsPage("today", { limit: 499 }),
      getDoctorAppointmentsPage("upcoming", { limit: 1 }),
      countDoctorAppointments(),
      getDoctorVerification(user.id),
      listConversations("doctor", RECENT_MESSAGES_SHOWN),
      countResultsToReview(),
    ]);
  const nextToday = today.appointments.find((item) => isActive(item));
  const details = await getVisitDetails(user.id, today.appointments);

  const stats: Stat[] = [
    {
      label: "Today's appointments",
      value: String(counts.today),
      hint: nextToday
        ? `Next at ${formatTime(nextToday.startsAt, nextToday.timezone)}`
        : "Nothing else today",
      icon: CalendarDaysIcon,
    },
    {
      label: "Next 7 days",
      value: String(counts.nextWeek),
      hint: `${counts.upcoming} upcoming in total`,
      icon: CalendarClockIcon,
    },
    {
      label: "Patients",
      value: String(counts.patients),
      hint: "Everyone who has booked you",
      icon: UsersIcon,
    },
    {
      label: "Needs outcome",
      value: String(counts.needsOutcome),
      hint:
        counts.needsOutcome > 0 ? "Mark completed or no-show" : "All caught up",
      icon: ClipboardCheckIcon,
      href: visitsHref("needsOutcome"),
    },
    {
      label: "Results to review",
      value: String(toReview),
      hint: toReview > 0 ? "Lab reports from your orders" : "All caught up",
      icon: FlaskConicalIcon,
      href: doctorRoutes.labResults,
    },
  ];

  return (
    <>
      <DashboardPageHeader
        title={`Welcome back, ${user.name}`}
        description="Here's what's happening with your practice today."
        actions={
          <Link
            href={doctorRoutes.appointments}
            className={buttonVariants({
              variant: "outline",
              className: "h-9 gap-1.5 px-4",
            })}
          >
            <CalendarDaysIcon aria-hidden />
            Full schedule
          </Link>
        }
      />
      {verification && (
        <VerificationBanner
          status={verification.status}
          title="Your profile isn't live"
          descriptions={doctorBannerText}
          href={doctorRoutes.verification}
        />
      )}
      <StatGrid stats={stats} />
      <AppointmentsPanel
        appointments={today.appointments}
        {...details}
        nextAppointment={next.appointments[0] ?? null}
      />
      <RecentMessagesCard
        userId={user.id}
        role="doctor"
        conversations={conversations}
      />
    </>
  );
}
