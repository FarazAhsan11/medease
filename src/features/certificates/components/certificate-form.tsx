"use client";

import { EyeIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { SelectableChip } from "@/components/shared/selectable-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { issueCertificate } from "@/features/certificates/actions/issue-certificate";
import {
  CERTIFICATE_KINDS,
  certificateKindLabels,
  MAX_REMARK,
  SICK_LEAVE_MAX_DAYS,
  type CertificateKind,
} from "@/features/certificates/lib/certificates";
import { useFormAction } from "@/hooks/use-form-action";
import { addDaysToDateKey } from "@/lib/datetime";
import { initialFormState } from "@/lib/form-state";

type DateRange = { min: string; max: string };

type CertificateFormProps = {
  appointmentId: string;
  // Clinic-time date keys from certificateDateRanges.
  visitDay: string;
  sickLeaveStart: DateRange;
  fitnessStart: DateRange;
};

const kindHints: Record<CertificateKind, string> = {
  sick_leave: "Unfit for work or study for a period.",
  fitness: "Fit to go back to work or study from a date.",
};

export function CertificateForm({
  appointmentId,
  visitDay,
  sickLeaveStart,
  fitnessStart,
}: CertificateFormProps) {
  const [kind, setKind] = useState<CertificateKind>("sick_leave");
  const [startsOn, setStartsOn] = useState(visitDay);
  const { pending, onSubmit, fieldError } = useFormAction(
    issueCertificate,
    initialFormState,
  );
  const id = (field: string) => `certificate-${field}-${appointmentId}`;
  const startRange = kind === "sick_leave" ? sickLeaveStart : fitnessStart;

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <input type="hidden" name="kind" value={kind} />

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Certificate</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CERTIFICATE_KINDS.map((option) => (
            <SelectableChip
              key={option}
              active={kind === option}
              onSelect={() => {
                setKind(option);
                setStartsOn(visitDay);
              }}
              className="grid gap-0.5 px-3 py-2.5 text-left"
            >
              <span className="font-medium">
                {certificateKindLabels[option]}
              </span>
              <span className="text-xs opacity-80">{kindHints[option]}</span>
            </SelectableChip>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id={id("starts")}
          label={kind === "sick_leave" ? "First day off" : "Fit to resume from"}
          error={fieldError("startsOn")}
        >
          <Input
            // Remount when the kind changes, so the bounds and value reset.
            key={kind}
            id={id("starts")}
            name="startsOn"
            type="date"
            required
            min={startRange.min}
            max={startRange.max}
            value={startsOn}
            onChange={(event) => setStartsOn(event.target.value)}
            className="w-fit"
            {...fieldErrorProps(id("starts"), fieldError("startsOn"))}
          />
        </FormField>
        {kind === "sick_leave" && (
          <FormField
            id={id("ends")}
            label="Last day off"
            hint={`Up to ${SICK_LEAVE_MAX_DAYS} days in all.`}
            error={fieldError("endsOn")}
          >
            <Input
              id={id("ends")}
              name="endsOn"
              type="date"
              required
              min={startsOn}
              max={
                startsOn && addDaysToDateKey(startsOn, SICK_LEAVE_MAX_DAYS - 1)
              }
              defaultValue={visitDay}
              className="w-fit"
              {...fieldErrorProps(id("ends"), fieldError("endsOn"))}
            />
          </FormField>
        )}
      </div>

      <FormField
        id={id("remark")}
        label="Remark (optional)"
        hint="Printed on the certificate, e.g. light duties for a week. Leave out the diagnosis unless the patient asked for it."
        error={fieldError("remark")}
      >
        <Textarea
          id={id("remark")}
          name="remark"
          rows={2}
          maxLength={MAX_REMARK}
          {...fieldErrorProps(id("remark"), fieldError("remark"))}
        />
      </FormField>

      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <EyeIcon className="size-3" aria-hidden />
        The patient can see and print it in the app. It can&apos;t be edited,
        only cancelled.
      </p>
      <Button
        type="submit"
        size="sm"
        disabled={pending}
        className="w-fit gap-1.5"
      >
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {pending ? "Issuing…" : "Issue certificate"}
      </Button>
    </form>
  );
}
