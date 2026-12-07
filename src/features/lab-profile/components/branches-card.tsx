import { PencilIcon, PlusIcon } from "lucide-react";
import Link from "next/link";

import { PanelCard } from "@/components/shared/panel-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { labRoutes } from "@/config/routes";
import { deleteLabBranch } from "@/features/lab-profile/actions/delete-lab-branch";
import { ConfirmDeleteDialog } from "@/features/lab-profile/components/confirm-delete-dialog";
import {
  branchKindLabels,
  formatBranchAddress,
  MAX_BRANCHES,
  type LabBranch,
} from "@/features/lab-profile/lib/lab-profile";

type BranchesCardProps = {
  branches: LabBranch[];
};

// Where patients come for a lab visit. Listed branches with hours are what
// patients choose from.
export function BranchesCard({ branches }: BranchesCardProps) {
  const full = branches.length >= MAX_BRANCHES;

  return (
    <PanelCard
      title="Branches and collection centres"
      description="Patients choose one of these for a lab visit."
      action={
        full ? (
          <Button size="sm" variant="outline" disabled className="gap-1.5">
            <PlusIcon aria-hidden />
            Add branch
          </Button>
        ) : (
          <Link
            href={labRoutes.newBranch}
            className={buttonVariants({
              size: "sm",
              variant: "outline",
              className: "gap-1.5",
            })}
          >
            <PlusIcon aria-hidden />
            Add branch
          </Link>
        )
      }
    >
      {branches.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Add the place patients visit, with its opening hours. Your lab is
          listed for patients once it has one.
        </p>
      ) : (
        <ul className="divide-y">
          {branches.map((branch) => (
            <li
              key={branch.id}
              className="flex items-start justify-between gap-3 px-5 py-3"
            >
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  {branch.name}
                  <span className="font-normal text-muted-foreground">
                    {branchKindLabels[branch.kind]}
                  </span>
                  {!branch.listed && (
                    <StatusBadge tone="muted">Not listed</StatusBadge>
                  )}
                  {branch.listed && branch.hours.length === 0 && (
                    <StatusBadge tone="warning">No hours</StatusBadge>
                  )}
                </p>
                <p className="text-xs break-words text-muted-foreground">
                  {formatBranchAddress(branch)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Link
                  href={labRoutes.branch(branch.id)}
                  aria-label={`Edit ${branch.name}`}
                  className={buttonVariants({
                    size: "icon-sm",
                    variant: "ghost",
                    className: "text-muted-foreground",
                  })}
                >
                  <PencilIcon />
                </Link>
                <ConfirmDeleteDialog
                  action={deleteLabBranch}
                  id={branch.id}
                  label={branch.name}
                  title={`Remove ${branch.name}?`}
                  description="Patients can no longer book visits there. A branch with visits still to come can't be removed: unlist it instead."
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
