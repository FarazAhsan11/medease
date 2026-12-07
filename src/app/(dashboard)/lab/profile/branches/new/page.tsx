import type { Metadata } from "next";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { labRoutes } from "@/config/routes";
import { BranchForm } from "@/features/lab-profile/components/branch-form";
import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";

export const metadata: Metadata = {
  title: "Add a branch",
};

export default async function NewBranchPage() {
  await requireLabMember("profile");

  return (
    <>
      <BackLink href={labRoutes.profile}>Lab profile</BackLink>
      <DashboardPageHeader
        title="Add a branch"
        description="A place patients visit for a sample, with its opening hours."
      />
      <BranchForm />
    </>
  );
}
