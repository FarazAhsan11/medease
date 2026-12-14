import type { ReactNode } from "react";

import { PanelCard } from "@/components/shared/panel-card";
import { MedicalProfileDetails } from "@/features/medical-profile/components/medical-profile-details";
import type { MedicalProfile } from "@/features/medical-profile/lib/medical-profile";

type MedicalProfileCardProps = {
  profile: MedicalProfile;
  viewer?: "doctor" | "patient";
  // The account holder edits a family member's profile in settings.
  action?: ReactNode;
  className?: string;
};

export function MedicalProfileCard({
  profile,
  viewer,
  action,
  className,
}: MedicalProfileCardProps) {
  return (
    <PanelCard title="Medical profile" action={action} className={className}>
      <div className="p-5">
        <MedicalProfileDetails profile={profile} viewer={viewer} />
      </div>
    </PanelCard>
  );
}
