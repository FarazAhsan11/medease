"use client";

import { Loader2Icon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { SelectField } from "@/components/shared/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { saveLabAccreditation } from "@/features/lab-profile/actions/save-lab-accreditation";
import {
  accreditationBodies,
  accreditationBodyLabels,
  type LabAccreditation,
} from "@/features/lab-profile/lib/lab-profile";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

type AccreditationSheetProps = {
  // Edits this one; without it the sheet adds a new one.
  accreditation?: LabAccreditation;
  disabled?: boolean;
  // Today's date key, the earliest a certificate can be valid until.
  today: string;
};

const bodyOptions = accreditationBodies.map((body) => ({
  value: body,
  label: accreditationBodyLabels[body],
}));

export function AccreditationSheet({
  accreditation,
  disabled,
  today,
}: AccreditationSheetProps) {
  const [open, setOpen] = useState(false);
  const { pending, onSubmit, fieldError } = useFormAction(
    saveLabAccreditation,
    initialFormState,
    { onSuccess: () => setOpen(false) },
  );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {accreditation ? (
        <SheetTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground"
              aria-label={`Edit ${accreditation.certificateNumber}`}
            />
          }
        >
          <PencilIcon />
        </SheetTrigger>
      ) : (
        <SheetTrigger
          disabled={disabled}
          render={<Button size="sm" variant="outline" className="gap-1.5" />}
        >
          <PlusIcon aria-hidden />
          Add
        </SheetTrigger>
      )}
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>
            {accreditation ? "Edit accreditation" : "Add an accreditation"}
          </SheetTitle>
          <SheetDescription>
            MedEase checks the number with the accrediting body before it shows
            on your page. Changing it sends it for checking again.
          </SheetDescription>
        </SheetHeader>
        {/* Remounts on each open, so an edit starts from the saved values. */}
        {open && (
          <form
            method="post"
            onSubmit={onSubmit}
            className="grid gap-4 px-4 pb-6"
            noValidate
          >
            <input type="hidden" name="id" value={accreditation?.id ?? ""} />
            <SelectField
              id="accreditation-body"
              name="body"
              label="Accredited by"
              options={bodyOptions}
              defaultValue={accreditation?.body ?? "pnac"}
              emptyLabel="Select…"
              error={fieldError("body")}
            />
            <FormField
              id="accreditation-standard"
              label="Standard"
              error={fieldError("standard")}
            >
              <Input
                id="accreditation-standard"
                name="standard"
                maxLength={60}
                defaultValue={accreditation?.standard ?? "ISO 15189"}
                {...fieldErrorProps(
                  "accreditation-standard",
                  fieldError("standard"),
                )}
              />
            </FormField>
            <FormField
              id="accreditation-number"
              label="Certificate or lab number"
              hint="As printed on the certificate."
              error={fieldError("certificateNumber")}
            >
              <Input
                id="accreditation-number"
                name="certificateNumber"
                maxLength={40}
                autoCapitalize="characters"
                defaultValue={accreditation?.certificateNumber ?? ""}
                {...fieldErrorProps(
                  "accreditation-number",
                  fieldError("certificateNumber"),
                )}
              />
            </FormField>
            <FormField
              id="accreditation-valid-until"
              label="Valid until"
              error={fieldError("validUntil")}
            >
              <Input
                id="accreditation-valid-until"
                name="validUntil"
                type="date"
                min={today}
                defaultValue={accreditation?.validUntil ?? ""}
                {...fieldErrorProps(
                  "accreditation-valid-until",
                  fieldError("validUntil"),
                )}
              />
            </FormField>
            <div className="flex justify-end border-t pt-4">
              <Button type="submit" disabled={pending} className="gap-2">
                {pending && (
                  <Loader2Icon className="animate-spin" aria-hidden />
                )}
                {pending ? "Sending…" : "Send for checking"}
              </Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
