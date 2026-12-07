import { ClipboardListIcon } from "lucide-react";
import Link from "next/link";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { StatGrid } from "@/components/shared/stat-grid";
import { VerificationBanner } from "@/components/shared/verification-banner";
import { buttonVariants } from "@/components/ui/button";
import { labRoutes } from "@/config/routes";
import { LAB_TIMEZONE } from "@/features/lab-booking/lib/lab-bookings";
import { NeedsAttentionCard } from "@/features/lab-dashboard/components/needs-attention-card";
import { TodayVisitsCard } from "@/features/lab-dashboard/components/today-visits-card";
import { getLabOverview } from "@/features/lab-dashboard/data/lab-overview";
import {
  attentionItems,
  overviewStats,
} from "@/features/lab-dashboard/lib/lab-overview";
import { LabSetupChecklist } from "@/features/lab-profile/components/lab-setup-checklist";
import { getLabSetup } from "@/features/lab-profile/data/lab-profile";
import { getLabVerification } from "@/features/lab-verification/data/lab-verification";
import { labBannerText } from "@/features/lab-verification/lib/lab-verification";
import {
  memberCan,
  requireLabMember,
} from "@/features/lab-staff/lib/lab-member.server";
import { toDateKey } from "@/lib/datetime";

export default async function LabOverviewPage() {
  const member = await requireLabMember("bookings.view");
  const seesAll = memberCan(member, "bookings.view_all");
  const today = toDateKey(new Date(), LAB_TIMEZONE);
  const isAdmin = memberCan(member, "profile");
  const [overview, verification, setup] = await Promise.all([
    getLabOverview(today),
    // Only the admin handles verification and setup, so only they wait for it.
    isAdmin ? getLabVerification(member.labId) : null,
    isAdmin ? getLabSetup() : null,
  ]);

  return (
    <>
      <DashboardPageHeader
        title={member.labName}
        description="Today's visits, samples in the lab and reports to sign."
        actions={
          <Link
            href={labRoutes.bookings}
            className={buttonVariants({
              variant: "outline",
              className: "h-9 gap-1.5 px-4",
            })}
          >
            <ClipboardListIcon aria-hidden />
            Manage bookings
          </Link>
        }
      />
      {verification && (
        <VerificationBanner
          status={verification.status}
          title="Your lab isn't live"
          descriptions={labBannerText}
          href={labRoutes.verification}
        />
      )}
      <StatGrid stats={overviewStats(overview)} />
      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <TodayVisitsCard
          counts={overview.day}
          ownHomeVisits={!seesAll}
          collects={memberCan(member, "bookings.collect")}
        />
        <div className="grid h-fit gap-6">
          {setup && !setup.live && <LabSetupChecklist setup={setup} />}
          <NeedsAttentionCard
            items={attentionItems(overview, memberCan(member, "reports.sign"))}
          />
        </div>
      </div>
    </>
  );
}
