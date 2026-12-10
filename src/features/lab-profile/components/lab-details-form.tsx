"use client";

import { Loader2Icon } from "lucide-react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { PanelCard } from "@/components/shared/panel-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { saveLabDetails } from "@/features/lab-profile/actions/save-lab-details";
import {
  MAX_ABOUT,
  type LabDetails,
} from "@/features/lab-profile/lib/lab-profile";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";
import { PhoneInput } from "@/components/shared/phone-input";

type LabDetailsFormProps = {
  details: LabDetails;
  email: string;
};

// The lab's name, contact and description, shown on its public page.
export function LabDetailsForm({ details, email }: LabDetailsFormProps) {
  const { pending, onSubmit, fieldError } = useFormAction(
    saveLabDetails,
    initialFormState,
  );

  return (
    <PanelCard
      title="Laboratory details"
      description="Shown to patients on your lab's page and when they book."
    >
      <form
        method="post"
        onSubmit={onSubmit}
        className="grid gap-4 p-5 sm:grid-cols-2"
        noValidate
      >
        <FormField
          id="lab-name"
          label="Laboratory name"
          hint={
            details.nameLocked
              ? "Checked against your licence. Contact support to change it."
              : "As it appears on your licence."
          }
          error={fieldError("name")}
          className="sm:col-span-2"
        >
          <Input
            id="lab-name"
            name="name"
            defaultValue={details.name}
            readOnly={details.nameLocked}
            maxLength={120}
            {...fieldErrorProps("lab-name", fieldError("name"))}
          />
        </FormField>
        <FormField
          id="lab-contact"
          label="Contact person"
          error={fieldError("contactPerson")}
        >
          <Input
            id="lab-contact"
            name="contactPerson"
            defaultValue={details.contactPerson}
            maxLength={120}
            autoComplete="name"
            {...fieldErrorProps("lab-contact", fieldError("contactPerson"))}
          />
        </FormField>
        <FormField
          id="lab-phone"
          label="Main phone"
          error={fieldError("phone")}
        >
          <PhoneInput
            id="lab-phone"
            name="phone"
            defaultValue={details.phone}
            autoComplete="tel"
            {...fieldErrorProps("lab-phone", fieldError("phone"))}
          />
        </FormField>
        <FormField
          id="lab-email"
          label="Account email"
          hint="You sign in with it and MedEase writes to you there."
          className="sm:col-span-2"
        >
          <Input id="lab-email" value={email} readOnly disabled />
        </FormField>
        <FormField
          id="lab-about"
          label="About your lab (optional)"
          hint={`What patients should know: services, equipment, report times. Up to ${MAX_ABOUT} characters.`}
          error={fieldError("about")}
          className="sm:col-span-2"
        >
          <Textarea
            id="lab-about"
            name="about"
            rows={4}
            maxLength={MAX_ABOUT}
            defaultValue={details.about ?? ""}
            {...fieldErrorProps("lab-about", fieldError("about"))}
          />
        </FormField>
        <div className="flex justify-end border-t pt-4 sm:col-span-2">
          <Button type="submit" disabled={pending} className="gap-2">
            {pending && <Loader2Icon className="animate-spin" aria-hidden />}
            {pending ? "Saving…" : "Save details"}
          </Button>
        </div>
      </form>
    </PanelCard>
  );
}
