import { ExternalLinkIcon } from "lucide-react";

import { PanelCard } from "@/components/shared/panel-card";
import { ReviewDecisionDialog } from "@/components/shared/review-decision-dialog";
import { reviewLabAccreditation } from "@/features/lab-profile/actions/review-lab-accreditation";
import { AccreditationStatusBadge } from "@/features/lab-profile/components/accreditation-status-badge";
import {
  accreditationBodyLabels,
  accreditationLookups,
  accreditationReviewCopy,
  accreditationTitle,
  type LabAccreditation,
} from "@/features/lab-profile/lib/lab-profile";
import { formatDateKey } from "@/lib/datetime";

type AccreditationReviewCardProps = {
  accreditations: LabAccreditation[];
  today: string;
};

const decisions = ["approved", "rejected"] as const;

// An admin checks each accreditation number against the body's own list.
export function AccreditationReviewCard({
  accreditations,
  today,
}: AccreditationReviewCardProps) {
  return (
    <PanelCard
      title="Accreditations"
      description="Shown on the lab's page once approved, until they expire."
    >
      {accreditations.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          The lab hasn&apos;t added any.
        </p>
      ) : (
        <ul className="divide-y">
          {accreditations.map((accreditation) => {
            const lookup = accreditationLookups[accreditation.body];
            const open =
              accreditation.status === "pending" &&
              accreditation.validUntil >= today;

            return (
              <li key={accreditation.id} className="grid gap-3 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {accreditationTitle(accreditation)}
                  </p>
                  <AccreditationStatusBadge
                    accreditation={accreditation}
                    today={today}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  {accreditationBodyLabels[accreditation.body]} · Number{" "}
                  <span className="font-medium text-foreground">
                    {accreditation.certificateNumber}
                  </span>{" "}
                  · Valid until {formatDateKey(accreditation.validUntil)}
                </p>
                {accreditation.reviewNote && (
                  <p className="text-xs text-muted-foreground">
                    Last note: {accreditation.reviewNote}
                  </p>
                )}
                {open && (
                  <div className="flex flex-wrap items-center gap-2">
                    {lookup && (
                      <a
                        href={lookup}
                        target="_blank"
                        rel="noreferrer"
                        className="mr-auto inline-flex items-center gap-1 text-sm text-primary hover:underline"
                      >
                        Look up the number
                        <ExternalLinkIcon className="size-3.5" aria-hidden />
                      </a>
                    )}
                    {decisions.map((decision) => (
                      <ReviewDecisionDialog
                        key={decision}
                        action={reviewLabAccreditation}
                        target={{
                          id: accreditation.id,
                          updatedAt: accreditation.updatedAt,
                        }}
                        decision={decision}
                        copy={accreditationReviewCopy[decision]}
                      />
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PanelCard>
  );
}
