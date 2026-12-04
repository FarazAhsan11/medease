import { DetailList } from "@/components/shared/detail-list";
import { NumberedList } from "@/features/verification/components/numbered-list";
import type { VerifiedDocument } from "@/features/verification/lib/verification";
import { formatDate } from "@/lib/datetime";

type LabReport = Extract<VerifiedDocument, { kind: "lab_report" }>;

// LAB-12: the lab, who signed it and the tests booked; never a result.
export function LabReportDetails({ document }: { document: LabReport }) {
  return (
    <>
      <DetailList
        items={[
          {
            label: "Document",
            value: document.isCorrection
              ? "Lab report (corrected)"
              : "Lab report",
          },
          {
            label: "Released",
            value: formatDate(document.issuedAt, document.timezone),
          },
          { label: "Lab", value: document.labName },
          ...(document.signerName
            ? [
                {
                  label: "Signed off by",
                  value: document.signerTitle
                    ? `${document.signerName}, ${document.signerTitle}`
                    : document.signerName,
                },
              ]
            : []),
          { label: "Patient initials", value: document.patientInitials },
        ]}
      />
      <NumberedList
        title="Tests"
        items={document.tests.map((test, index) => (
          <span key={index} className="font-medium">
            {test}
          </span>
        ))}
      />
    </>
  );
}
