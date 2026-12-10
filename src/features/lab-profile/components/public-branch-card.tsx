import { ExternalLinkIcon, MapPinIcon, PhoneIcon } from "lucide-react";

import { WeeklyHoursList } from "@/components/shared/weekly-hours-list";
import {
  branchKindLabels,
  branchMapUrl,
  formatBranchAddress,
  type LabBranch,
} from "@/features/lab-profile/lib/lab-profile";
import { telHref } from "@/lib/format";
import { formatPhone } from "@/lib/phone";

type PublicBranchCardProps = {
  branch: LabBranch;
  // The lab's main number, when the branch has none of its own.
  labPhone: string;
};

// One branch on a lab's public page: where it is and when it's open.
export function PublicBranchCard({ branch, labPhone }: PublicBranchCardProps) {
  const phone = branch.phone ?? labPhone;

  return (
    <li className="grid gap-4 rounded-2xl border bg-card p-5 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0 space-y-2">
        <div>
          <h3 className="text-sm font-semibold break-words">{branch.name}</h3>
          <p className="text-xs text-muted-foreground">
            {branchKindLabels[branch.kind]}
          </p>
        </div>
        <ul className="grid gap-1.5 text-sm text-muted-foreground">
          <li className="flex items-start gap-2">
            <MapPinIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="break-words">{formatBranchAddress(branch)}</span>
          </li>
          <li className="flex items-center gap-2">
            <PhoneIcon className="size-4 shrink-0" aria-hidden />
            <a href={telHref(phone)} className="hover:underline">
              {formatPhone(phone)}
            </a>
          </li>
          <li className="flex items-center gap-2">
            <ExternalLinkIcon className="size-4 shrink-0" aria-hidden />
            <a
              href={branchMapUrl(branch)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              Open in Google Maps
            </a>
          </li>
        </ul>
      </div>
      <div className="sm:min-w-52">
        <h4 className="sr-only">Opening hours</h4>
        <WeeklyHoursList hours={branch.hours} />
      </div>
    </li>
  );
}
