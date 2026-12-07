import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { labRoutes } from "@/config/routes";
import { BranchForm } from "@/features/lab-profile/components/branch-form";
import { getLabBranch } from "@/features/lab-profile/data/lab-profile";
import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";

export const metadata: Metadata = {
  title: "Edit branch",
};

export default async function EditBranchPage({
  params,
}: PageProps<"/lab/profile/branches/[branchId]">) {
  const { branchId } = await params;
  if (!z.uuid().safeParse(branchId).success) notFound();

  const member = await requireLabMember("profile");
  const branch = await getLabBranch(member.labId, branchId);
  if (!branch) notFound();

  return (
    <>
      <BackLink href={labRoutes.profile}>Lab profile</BackLink>
      <DashboardPageHeader
        title={branch.name}
        description="Changes apply to new bookings. Visits already booked stay as they are."
      />
      <BranchForm branch={branch} />
    </>
  );
}
