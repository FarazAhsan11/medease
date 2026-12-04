import {
  CircleCheckIcon,
  CircleXIcon,
  HistoryIcon,
  type LucideIcon,
} from "lucide-react";

import { DetailList } from "@/components/shared/detail-list";
import {
  certificateKindLabels,
  describeCertificatePeriod,
} from "@/features/certificates/lib/certificates";
import { medicineFormLabels } from "@/features/prescriptions/lib/prescriptions";
import type { VerifiedDocument } from "@/features/verification/lib/verification";
import { formatDate, formatDateKey } from "@/lib/datetime";
import { cn } from "@/lib/utils";

type Verdict = {
  icon: LucideIcon;
  title: string;
  description: string;
  className: string;
};

function verdictFor(document: VerifiedDocument): Verdict {
  const noun =
    document.kind === "prescription" ? "prescription" : "medical certificate";
  if (document.status === "cancelled") {
    return {
      icon: CircleXIcon,
      title: `This ${noun} was cancelled`,
      description: `The doctor cancelled it${document.cancelledAt ? ` on ${formatDate(document.cancelledAt, document.timezone)}` : ""}. Don't accept it.`,
      className: "bg-destructive/10 text-destructive",
    };
  }
  if (document.status === "replaced") {
    return {
      icon: HistoryIcon,
      title: "This prescription was replaced",
      description:
        "The doctor issued a newer version. Ask the patient for the latest one.",
      className: "bg-warning-soft text-warning",
    };
  }
  return {
    icon: CircleCheckIcon,
    title: `Valid ${noun}`,
    description:
      "Issued by the doctor below and not cancelled. Check the details match the paper.",
    className: "bg-success-soft text-success",
  };
}

// The answer for a code that matched (RX-03, RX-05): the verdict first, then
// only what's needed to match the paper.
export function VerificationResult({
  document,
}: {
  document: VerifiedDocument;
}) {
  const verdict = verdictFor(document);
  const Icon = verdict.icon;

  return (
    <div className="grid gap-5">
      <div
        role="status"
        className={cn("flex gap-3 rounded-xl p-4", verdict.className)}
      >
        <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="text-sm font-semibold">{verdict.title}</p>
          <p className="mt-0.5 text-sm">{verdict.description}</p>
        </div>
      </div>

      <DetailList
        items={[
          {
            label: "Document",
            value:
              document.kind === "prescription"
                ? "Prescription"
                : `Medical certificate: ${certificateKindLabels[document.certificateKind]}`,
          },
          {
            label: "Issued",
            value: formatDate(document.issuedAt, document.timezone),
          },
          { label: "Doctor", value: document.doctorName },
          { label: "Specialty", value: document.doctorSpecialization },
          { label: "PMDC number", value: document.doctorLicense },
          { label: "Patient initials", value: document.patientInitials },
          ...(document.kind === "certificate"
            ? [
                {
                  label: "Seen by the doctor",
                  value: formatDateKey(document.assessedOn),
                },
                {
                  label:
                    document.certificateKind === "sick_leave"
                      ? "Unfit for work or study"
                      : "Fit to resume",
                  value: describeCertificatePeriod({
                    kind: document.certificateKind,
                    startsOn: document.startsOn,
                    endsOn: document.endsOn,
                  }),
                },
              ]
            : []),
        ]}
      />

      {document.kind === "prescription" && (
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold">
            Medicines{" "}
            <span className="font-normal text-muted-foreground">
              ({document.medicines.length})
            </span>
          </h2>
          <ol className="grid gap-1.5 text-sm">
            {document.medicines.map((item, index) => (
              <li key={index} className="flex gap-2">
                <span className="w-5 shrink-0 text-muted-foreground">
                  {index + 1}.
                </span>
                <span>
                  <span className="font-medium">{item.medicine}</span>
                  {item.strength && ` ${item.strength}`}
                  <span className="text-muted-foreground">
                    {" "}
                    · {medicineFormLabels[item.form]}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
