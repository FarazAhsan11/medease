import { PanelCard } from "@/components/shared/panel-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { CLINIC_TIMEZONE, formatDate } from "@/lib/datetime";

import type { AccountDeletion } from "../data/account-deletion";
import { CancelAccountDeletionForm } from "./cancel-account-deletion-form";
import { DeleteAccountDialog } from "./delete-account-dialog";

export function DeleteAccountCard({
  deletion,
}: {
  deletion: AccountDeletion | null;
}) {
  return (
    <PanelCard
      title="Delete account"
      description="Remove your account and personal details."
      action={
        deletion ? (
          <StatusBadge tone="warning">Scheduled</StatusBadge>
        ) : undefined
      }
    >
      <div className="grid gap-3 p-5">
        {!deletion ? (
          <>
            <p className="text-sm text-muted-foreground">
              Cancel any booked visits and lab visits first. You&apos;ll have 14
              days to change your mind.
            </p>
            <DeleteAccountDialog />
          </>
        ) : deletion.inProgress ? (
          <p className="text-sm text-muted-foreground">
            Your account is being deleted now.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Your account will be deleted on{" "}
              <span className="font-medium text-foreground">
                {formatDate(deletion.deleteAfter, CLINIC_TIMEZONE)}
              </span>
              . You can&apos;t book visits until you cancel this.
            </p>
            <CancelAccountDeletionForm />
          </>
        )}
      </div>
    </PanelCard>
  );
}
