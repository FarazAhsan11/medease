import Link from "next/link";

import { PanelCard } from "@/components/shared/panel-card";
import { adminRoutes } from "@/config/routes";
import type { PendingAccreditation } from "@/features/lab-profile/data/lab-profile";
import {
  accreditationTitle,
  PENDING_SHOWN,
} from "@/features/lab-profile/lib/lab-profile";

type PendingAccreditationsCardProps = {
  accreditations: PendingAccreditation[];
  labNames: Map<string, string>;
};

// Accreditations waiting for an admin, each linked to its lab's review page.
export function PendingAccreditationsCard({
  accreditations,
  labNames,
}: PendingAccreditationsCardProps) {
  return (
    <PanelCard
      title="Accreditations to check"
      description={`${accreditations.length >= PENDING_SHOWN ? `${PENDING_SHOWN}+` : accreditations.length} waiting, longest first`}
    >
      <ul className="divide-y">
        {accreditations.map((accreditation) => (
          <li
            key={accreditation.id}
            className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
          >
            <Link
              href={adminRoutes.lab(accreditation.labId)}
              className="font-medium hover:underline"
            >
              {labNames.get(accreditation.labId) ?? "Lab"}
            </Link>
            <span className="text-muted-foreground">
              {accreditationTitle(accreditation)} ·{" "}
              {accreditation.certificateNumber}
            </span>
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}
