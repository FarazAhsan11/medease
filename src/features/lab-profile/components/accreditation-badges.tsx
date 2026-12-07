import { ShieldCheckIcon } from "lucide-react";

import { StatusBadge } from "@/components/shared/status-badge";
import type { PublicAccreditation } from "@/features/lab-profile/data/lab-profile";
import { accreditationTitle } from "@/features/lab-profile/lib/lab-profile";
import { formatDateKey } from "@/lib/datetime";

// Accreditations MedEase has checked, with the number to look up.
export function AccreditationBadges({
  accreditations,
}: {
  accreditations: PublicAccreditation[];
}) {
  return (
    <ul className="flex flex-wrap gap-2">
      {accreditations.map((accreditation) => (
        <li key={accreditation.id}>
          <StatusBadge tone="success">
            <ShieldCheckIcon className="size-3" aria-hidden />
            {accreditationTitle(accreditation)} ·{" "}
            {accreditation.certificateNumber}
            <span className="sr-only">
              , valid until {formatDateKey(accreditation.validUntil)}
            </span>
          </StatusBadge>
        </li>
      ))}
    </ul>
  );
}
