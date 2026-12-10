"use client";

import { Loader2Icon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { PanelCard } from "@/components/shared/panel-card";
import { SelectField } from "@/components/shared/select-field";
import { SettingRow } from "@/components/shared/setting-row";
import { WeeklyHoursCard } from "@/components/shared/weekly-hours-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { saveLabBranch } from "@/features/lab-profile/actions/save-lab-branch";
import {
  branchKindLabels,
  branchKinds,
  formatCoordinates,
  MIN_OPEN_MINUTES,
  type LabBranch,
} from "@/features/lab-profile/lib/lab-profile";
import { useFormAction } from "@/hooks/use-form-action";
import { cities } from "@/lib/cities";
import { initialFormState } from "@/lib/form-state";
import {
  findWeekProblems,
  toWeeklyRanges,
  toWeekSchedule,
  type WeekSchedule,
} from "@/lib/weekly-hours";
import { PhoneInput } from "@/components/shared/phone-input";

type BranchFormProps = {
  // Edits this branch; without it the form adds one.
  branch?: LabBranch;
};

const kindOptions = branchKinds.map((kind) => ({
  value: kind,
  label: branchKindLabels[kind],
}));

// A branch's address and week of opening hours, saved together.
export function BranchForm({ branch }: BranchFormProps) {
  const [schedule, setSchedule] = useState<WeekSchedule>(() =>
    toWeekSchedule(branch?.hours ?? []),
  );
  const [listed, setListed] = useState(branch?.listed ?? true);
  const { pending, onSubmit, fieldError } = useFormAction(
    saveLabBranch,
    initialFormState,
  );

  const problems = findWeekProblems(schedule, MIN_OPEN_MINUTES);
  const hasHours = Object.values(schedule).some((ranges) => ranges.length > 0);

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      className="grid gap-6 xl:grid-cols-[1fr_1.2fr]"
      noValidate
    >
      <input type="hidden" name="id" value={branch?.id ?? ""} />
      <input
        type="hidden"
        name="ranges"
        value={JSON.stringify(toWeeklyRanges(schedule))}
      />
      <input type="hidden" name="listed" value={String(listed)} />

      <PanelCard
        title="Branch details"
        description="Shown to patients on your lab's page and on their booking."
        className="h-fit"
      >
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <FormField
            id="branch-name"
            label="Name"
            hint="Patients pick the branch by this name, so use the area."
            error={fieldError("name")}
          >
            <Input
              id="branch-name"
              name="name"
              maxLength={80}
              placeholder="Gulberg"
              defaultValue={branch?.name ?? ""}
              {...fieldErrorProps("branch-name", fieldError("name"))}
            />
          </FormField>
          <SelectField
            id="branch-kind"
            name="kind"
            label="Type"
            options={kindOptions}
            defaultValue={branch?.kind ?? "branch"}
            emptyLabel="Select…"
            hint="A collection centre takes samples and sends them on."
            error={fieldError("kind")}
          />
          <FormField
            id="branch-street"
            label="Street address"
            error={fieldError("streetAddress")}
            className="sm:col-span-2"
          >
            <Input
              id="branch-street"
              name="streetAddress"
              maxLength={160}
              autoComplete="street-address"
              placeholder="12 Main Boulevard"
              defaultValue={branch?.streetAddress ?? ""}
              {...fieldErrorProps("branch-street", fieldError("streetAddress"))}
            />
          </FormField>
          <FormField id="branch-area" label="Area" error={fieldError("area")}>
            <Input
              id="branch-area"
              name="area"
              maxLength={80}
              placeholder="Gulberg III"
              defaultValue={branch?.area ?? ""}
              {...fieldErrorProps("branch-area", fieldError("area"))}
            />
          </FormField>
          <SelectField
            id="branch-city"
            name="city"
            label="City"
            options={cities}
            defaultValue={branch?.city}
            emptyLabel="Select…"
            error={fieldError("city")}
          />
          <FormField
            id="branch-phone"
            label="Phone (optional)"
            hint="Leave blank to use your lab's main number."
            error={fieldError("phone")}
          >
            <PhoneInput
              id="branch-phone"
              name="phone"
              defaultValue={branch?.phone}
              {...fieldErrorProps("branch-phone", fieldError("phone"))}
            />
          </FormField>
          <FormField
            id="branch-coordinates"
            label="Map pin (optional)"
            hint="In Google Maps, right-click the entrance and click the numbers to copy them."
            error={fieldError("coordinates")}
          >
            <Input
              id="branch-coordinates"
              name="coordinates"
              inputMode="decimal"
              placeholder="31.5204, 74.3587"
              defaultValue={branch ? formatCoordinates(branch) : ""}
              {...fieldErrorProps(
                "branch-coordinates",
                fieldError("coordinates"),
              )}
            />
          </FormField>
          <div className="sm:col-span-2">
            <SettingRow
              label="Listed for patients"
              description={
                hasHours
                  ? "Patients can choose this branch for a lab visit."
                  : "Add opening hours to list this branch."
              }
              htmlFor="branch-listed"
            >
              <Switch
                id="branch-listed"
                checked={listed}
                onCheckedChange={setListed}
              />
            </SettingRow>
          </div>
        </div>
        <div className="flex justify-end border-t px-5 py-4">
          <Button type="submit" disabled={pending} className="gap-2">
            {pending && <Loader2Icon className="animate-spin" aria-hidden />}
            {pending ? "Saving…" : branch ? "Save branch" : "Add branch"}
          </Button>
        </div>
      </PanelCard>

      <WeeklyHoursCard
        title="Opening hours"
        description="When patients can walk in for a sample. Visits are booked by day."
        schedule={schedule}
        problems={problems}
        onChange={setSchedule}
        defaultRange={{ start: "08:00", end: "20:00" }}
        offLabel="Closed"
      />
    </form>
  );
}
