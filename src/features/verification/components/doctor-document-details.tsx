import { Fragment } from "react";

import { DetailList } from "@/components/shared/detail-list";
import {
  certificateKindLabels,
  describeCertificatePeriod,
} from "@/features/certificates/lib/certificates";
import { NumberedList } from "@/features/verification/components/numbered-list";
import { medicineFormLabels } from "@/features/prescriptions/lib/prescriptions";
import type { VerifiedDocument } from "@/features/verification/lib/verification";
import { formatDate, formatDateKey } from "@/lib/datetime";

type DoctorDocument = Exclude<VerifiedDocument, { kind: "lab_report" }>;

// RX-03, RX-05: the doctor, the patient's initials, and the medicines or the
// certificate's dates.
export function DoctorDocumentDetails({
  document,
}: {
  document: DoctorDocument;
}) {
  return (
    <>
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
        <NumberedList
          title="Medicines"
          items={document.medicines.map((item, index) => (
            <Fragment key={index}>
              <span className="font-medium">{item.medicine}</span>
              {item.strength && ` ${item.strength}`}
              <span className="text-muted-foreground">
                {" "}
                · {medicineFormLabels[item.form]}
              </span>
            </Fragment>
          ))}
        />
      )}
    </>
  );
}
