import type { Metadata } from "next";
import { ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { buttonVariants } from "@/components/ui/button";
import { publicRoutes } from "@/config/routes";
import { ChangePasswordCard } from "@/features/auth/components/change-password-card";
import { LAB_TIMEZONE } from "@/features/lab-booking/lib/lab-bookings";
import { AccreditationsCard } from "@/features/lab-profile/components/accreditations-card";
import { BranchesCard } from "@/features/lab-profile/components/branches-card";
import { LabDetailsForm } from "@/features/lab-profile/components/lab-details-form";
import {
  getLabAccreditations,
  getLabBranches,
  getLabDetails,
  getLabSetup,
} from "@/features/lab-profile/data/lab-profile";
import {
  memberCan,
  requireLabMember,
} from "@/features/lab-staff/lib/lab-member.server";
import { toDateKey } from "@/lib/datetime";

export const metadata: Metadata = {
  title: "Lab profile",
};

// The lab's details, branches and accreditations (LAB-14). Staff see only
// their own account here; the lab's profile is the admin's.
export default async function LabProfilePage() {
  const member = await requireLabMember();
  if (!memberCan(member, "profile")) {
    return (
      <>
        <DashboardPageHeader
          title="Your account"
          description={`You sign in to ${member.labName} with this account.`}
        />
        <div className="max-w-xl">
          <ChangePasswordCard />
        </div>
      </>
    );
  }

  const [details, branches, accreditations, setup] = await Promise.all([
    getLabDetails(member.labId),
    getLabBranches(member.labId),
    getLabAccreditations(member.labId),
    getLabSetup(),
  ]);
  if (!details) notFound();
  const today = toDateKey(new Date(), LAB_TIMEZONE);

  return (
    <>
      <DashboardPageHeader
        title="Lab profile"
        description="What patients see about your lab: details, branches and accreditations."
        actions={
          setup?.live && (
            <Link
              href={publicRoutes.lab(member.labId)}
              className={buttonVariants({
                variant: "outline",
                className: "h-9 gap-1.5 px-4",
              })}
            >
              <ExternalLinkIcon aria-hidden />
              View your page
            </Link>
          )
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="grid h-fit gap-6">
          <LabDetailsForm details={details} email={member.user.email} />
          <BranchesCard branches={branches} />
        </div>
        <div className="grid h-fit gap-6">
          <AccreditationsCard accreditations={accreditations} today={today} />
          <ChangePasswordCard />
        </div>
      </div>
    </>
  );
}
