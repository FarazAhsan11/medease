import type { ReviewDecision, ReviewDecisionCopy } from "@/lib/verification";

export const PMDC_REGISTER_URL = "https://pmdc.pk";

export type DoctorDocuments = {
  photo: boolean;
  license: boolean;
  degree: boolean;
  // Approved or waiting to be checked.
  signature: boolean;
};

export const hasAllDocuments = ({
  photo,
  license,
  degree,
  signature,
}: DoctorDocuments) => photo && license && degree && signature;

// The signature printed on prescriptions, and a new one waiting for a check.
export type DoctorSignature = {
  path: string | null;
  pendingPath: string | null;
  submittedAt: string | null;
  // Why the last one sent wasn't accepted.
  note: string | null;
};

export const doctorReviewCopy: Record<ReviewDecision, ReviewDecisionCopy> = {
  approved: {
    trigger: "Approve",
    title: "Approve this doctor?",
    description:
      "Only approve after checking their license against the PMDC register. They'll appear in search, and patients can book them.",
    confirm: "Approve doctor",
    pending: "Approving…",
  },
  needs_info: {
    trigger: "Ask for more information",
    title: "Ask for more information?",
    description:
      "They stay hidden from patients and go back into this queue when they send new documents.",
    confirm: "Send request",
    pending: "Sending…",
    noteLabel: "What do you need from them?",
  },
  rejected: {
    trigger: "Reject",
    title: "Reject this doctor?",
    description: "This is final. They stay hidden from patients.",
    confirm: "Reject doctor",
    pending: "Rejecting…",
    noteLabel: "Reason, shown to the doctor",
  },
};

// An approved doctor's new signature: use it, or ask for another.
export const signatureDecisions = ["approved", "needs_info"] as const;

export const signatureReviewCopy: Record<
  (typeof signatureDecisions)[number],
  ReviewDecisionCopy
> = {
  approved: {
    trigger: "Approve signature",
    title: "Approve this signature?",
    description:
      "It prints on the prescriptions they issue from now on. Earlier prescriptions keep the signature they were issued with.",
    confirm: "Approve signature",
    pending: "Approving…",
  },
  needs_info: {
    trigger: "Ask for a new one",
    title: "Ask for a new signature?",
    description:
      "This one is dropped. Their current signature, if any, keeps printing.",
    confirm: "Send request",
    pending: "Sending…",
    noteLabel: "What's wrong with it?",
  },
};

export const doctorBannerText = {
  pending:
    "Patients can't find you yet. Finish your checklist so our team can verify you.",
  needs_info: "Our team needs something from you before you can go live.",
  rejected: "We couldn't verify your account. See why on your status page.",
};
