import { PanelCard } from "@/components/shared/panel-card";
import { deleteLabAccreditation } from "@/features/lab-profile/actions/delete-lab-accreditation";
import { AccreditationSheet } from "@/features/lab-profile/components/accreditation-sheet";
import { AccreditationStatusBadge } from "@/features/lab-profile/components/accreditation-status-badge";
import { ConfirmDeleteDialog } from "@/features/lab-profile/components/confirm-delete-dialog";
import {
  accreditationTitle,
  MAX_ACCREDITATIONS,
  type LabAccreditation,
} from "@/features/lab-profile/lib/lab-profile";
import { formatDateKey } from "@/lib/datetime";

type AccreditationsCardProps = {
  accreditations: LabAccreditation[];
  today: string;
};

// The lab's accreditations. Each shows to patients once an admin has checked
// its number, until it expires.
export function AccreditationsCard({
  accreditations,
  today,
}: AccreditationsCardProps) {
  return (
    <PanelCard
      title="Accreditations"
      description="ISO 15189 and others, shown once MedEase has checked them."
      action={
        <AccreditationSheet
          today={today}
          disabled={accreditations.length >= MAX_ACCREDITATIONS}
        />
      }
    >
      {accreditations.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Optional. Add your PNAC or other accreditation so patients can see
          it.
        </p>
      ) : (
        <ul className="divide-y">
          {accreditations.map((accreditation) => (
            <li
              key={accreditation.id}
              className="flex items-start justify-between gap-3 px-5 py-3"
            >
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  {accreditationTitle(accreditation)}
                  <AccreditationStatusBadge
                    accreditation={accreditation}
                    today={today}
                  />
                </p>
                <p className="text-xs text-muted-foreground">
                  {accreditation.certificateNumber} · Valid until{" "}
                  {formatDateKey(accreditation.validUntil)}
                </p>
                {accreditation.status === "rejected" &&
                  accreditation.reviewNote && (
                    <p className="mt-1 text-xs break-words text-destructive">
                      {accreditation.reviewNote}
                    </p>
                  )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AccreditationSheet
                  accreditation={accreditation}
                  today={today}
                />
                <ConfirmDeleteDialog
                  action={deleteLabAccreditation}
                  id={accreditation.id}
                  label={accreditation.certificateNumber}
                  title="Remove this accreditation?"
                  description="It no longer shows on your lab's page. You can add it again later; MedEase checks it again."
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
