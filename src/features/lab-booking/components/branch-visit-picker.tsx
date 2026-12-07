"use client";

import { DatePickerChips } from "@/components/shared/date-picker-chips";
import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  branchKindLabels,
  formatBranchAddress,
  type LabBranch,
} from "@/features/lab-profile/lib/lab-profile";
import type { DateOption } from "@/lib/schedule";

type BranchVisitPickerProps = {
  branches: LabBranch[];
  branchId: string | null;
  onBranchChange: (branchId: string) => void;
  days: DateOption[];
  visitDate: string | null;
  onDateChange: (date: string) => void;
  branchError?: string;
  dateError?: string;
};

// Which branch to visit, then a day it opens. One branch needs no choice.
export function BranchVisitPicker({
  branches,
  branchId,
  onBranchChange,
  days,
  visitDate,
  onDateChange,
  branchError,
  dateError,
}: BranchVisitPickerProps) {
  const branch = branches.find((item) => item.id === branchId);

  return (
    <div className="space-y-4">
      {branches.length > 1 ? (
        <FormField
          id="lab-booking-branch"
          label="Which branch will you visit?"
          error={branchError}
        >
          <NativeSelect
            id="lab-booking-branch"
            value={branchId ?? ""}
            onChange={(event) => onBranchChange(event.target.value)}
            className="w-full"
            {...fieldErrorProps("lab-booking-branch", branchError)}
          >
            <NativeSelectOption value="">Select…</NativeSelectOption>
            {branches.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {item.name}, {item.area}, {item.city}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
      ) : null}

      {branch && (
        <p className="text-sm text-muted-foreground">
          {branches.length === 1 && (
            <span className="font-medium text-foreground">
              {branch.name} ({branchKindLabels[branch.kind].toLowerCase()}){" "}
            </span>
          )}
          {formatBranchAddress(branch)}
        </p>
      )}

      {branch &&
        (days.length > 0 ? (
          <div className="space-y-2">
            <DatePickerChips
              dates={days}
              value={visitDate}
              onChange={(date) => onDateChange(date.value)}
            />
            <p className="text-xs text-muted-foreground">
              {dateError ?? "Only days this branch is open. Visit during its hours."}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            This branch isn&apos;t open in the next two weeks. Choose another.
          </p>
        ))}
    </div>
  );
}
