import { StatusBadge } from "@/components/shared/status-badge";
import type { LabAccreditation } from "@/features/lab-profile/lib/lab-profile";

const badges = {
  pending: { tone: "warning", label: "Being checked" },
  approved: { tone: "success", label: "Verified" },
  rejected: { tone: "danger", label: "Not approved" },
  expired: { tone: "muted", label: "Expired" },
} as const;

type AccreditationStatusBadgeProps = {
  accreditation: Pick<LabAccreditation, "status" | "validUntil">;
  // Today's date key in Pakistan.
  today: string;
};

export function AccreditationStatusBadge({
  accreditation,
  today,
}: AccreditationStatusBadgeProps) {
  const badge =
    accreditation.validUntil < today
      ? badges.expired
      : badges[accreditation.status];

  return <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>;
}
