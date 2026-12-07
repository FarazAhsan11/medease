import { ChecklistCard } from "@/components/shared/checklist-card";
import { labRoutes } from "@/config/routes";
import type { LabSetup } from "@/features/lab-profile/lib/lab-profile";

// What the lab admin still has to do before patients can find the lab, and
// what's worth doing after.
export function LabSetupChecklist({ setup }: { setup: LabSetup }) {
  return (
    <ChecklistCard
      title={setup.live ? "Your lab page" : "Before you go live"}
      items={[
        {
          label: "Verified by our team",
          done: setup.verificationStatus === "approved",
          link: { href: labRoutes.verification, label: "Open" },
        },
        {
          label: "Email address confirmed",
          done: setup.emailConfirmed,
        },
        {
          label: "A listed branch with opening hours",
          done: setup.branchesWithHours > 0,
          link: {
            href: setup.branches > 0 ? labRoutes.profile : labRoutes.newBranch,
            label: setup.branches > 0 ? "List a branch" : "Add branch",
          },
        },
        {
          label: "Tests listed with prices",
          done: setup.listedTests > 0,
          link: { href: labRoutes.tests, label: "Add tests" },
        },
        {
          label: "Home collection (optional)",
          done: setup.homeCollection,
          link: { href: labRoutes.homeCollection, label: "Set up" },
        },
        {
          label: "Accreditation (optional)",
          done: setup.accreditations > 0,
          link: { href: labRoutes.profile, label: "Add" },
        },
      ]}
    />
  );
}
