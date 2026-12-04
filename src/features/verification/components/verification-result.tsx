import {
  CircleCheckIcon,
  CircleXIcon,
  HistoryIcon,
  type LucideIcon,
} from "lucide-react";

import { DoctorDocumentDetails } from "@/features/verification/components/doctor-document-details";
import { LabReportDetails } from "@/features/verification/components/lab-report-details";
import type { VerifiedDocument } from "@/features/verification/lib/verification";
import { formatDate } from "@/lib/datetime";
import { cn } from "@/lib/utils";

type Verdict = {
  icon: LucideIcon;
  title: string;
  description: string;
  className: string;
};

const nouns: Record<VerifiedDocument["kind"], string> = {
  prescription: "prescription",
  certificate: "medical certificate",
  lab_report: "lab report",
};

function verdictFor(document: VerifiedDocument): Verdict {
  const noun = nouns[document.kind];
  if (document.kind === "lab_report") {
    return document.status === "replaced"
      ? {
          icon: HistoryIcon,
          title: "This lab report was corrected",
          description:
            "The lab released a corrected report that replaces this one. Ask the patient for the latest report.",
          className: "bg-warning-soft text-warning",
        }
      : {
          icon: CircleCheckIcon,
          title: document.isCorrection
            ? "Current lab report (a correction)"
            : "Current lab report",
          description:
            "Released by the lab below and not replaced by a correction. Check the details match the paper.",
          className: "bg-success-soft text-success",
        };
  }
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

// The answer for a code that matched (RX-03, RX-05, LAB-12): the verdict first, then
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

      {document.kind === "lab_report" ? (
        <LabReportDetails document={document} />
      ) : (
        <DoctorDocumentDetails document={document} />
      )}
    </div>
  );
}
