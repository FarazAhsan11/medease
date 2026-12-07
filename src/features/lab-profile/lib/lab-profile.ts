// Lab profile, branches and accreditations (LAB-14). Safe to import from
// client components. Design: docs/lab-profile.md.

import type { WeeklyRange } from "@/lib/weekly-hours";

// Match the checks on lab_profiles, lab_branches and lab_accreditations.
export const MAX_ABOUT = 600;
export const MAX_BRANCHES = 50;
export const MAX_ACCREDITATIONS = 10;
// The admin queue shows this many at a time.
export const PENDING_SHOWN = 100;
// 3 ranges a day, 7 days.
export const MAX_BRANCH_RANGES = 21;
// The shortest opening range the editor accepts.
export const MIN_OPEN_MINUTES = 30;

export const branchKinds = ["branch", "collection_centre"] as const;
export type BranchKind = (typeof branchKinds)[number];

export const branchKindLabels: Record<BranchKind, string> = {
  branch: "Branch",
  collection_centre: "Collection centre",
};

export const accreditationBodies = ["pnac", "cap", "jci", "other"] as const;
export type AccreditationBody = (typeof accreditationBodies)[number];

export const accreditationBodyLabels: Record<AccreditationBody, string> = {
  pnac: "PNAC (Pakistan National Accreditation Council)",
  cap: "College of American Pathologists",
  jci: "Joint Commission International",
  other: "Other",
};

export const accreditationBodyShortLabels: Record<AccreditationBody, string> = {
  pnac: "PNAC",
  cap: "CAP",
  jci: "JCI",
  other: "",
};

// Where an admin checks a number. PNAC lists every accredited lab with its
// number and validity.
export const accreditationLookups: Partial<Record<AccreditationBody, string>> =
  {
    pnac: "https://pnac.gov.pk/Medical-Laboratories/Active",
  };

export type AccreditationStatus = "pending" | "approved" | "rejected";

export type LabBranch = {
  id: string;
  name: string;
  kind: BranchKind;
  streetAddress: string;
  area: string;
  city: string;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  listed: boolean;
  hours: WeeklyRange[];
};

export type LabAccreditation = {
  id: string;
  body: AccreditationBody;
  standard: string;
  certificateNumber: string;
  validUntil: string;
  status: AccreditationStatus;
  reviewNote: string | null;
  updatedAt: string;
};

export type LabDetails = {
  name: string;
  contactPerson: string;
  phone: string;
  about: string | null;
  // The name was checked against the licence; it changes through support.
  nameLocked: boolean;
};

export type LabSetup = {
  verificationStatus: string;
  emailConfirmed: boolean;
  branches: number;
  branchesWithHours: number;
  listedTests: number;
  homeCollection: boolean;
  accreditations: number;
  live: boolean;
};

// "PNAC ISO 15189", or the standard alone for another body.
export const accreditationTitle = (
  accreditation: Pick<LabAccreditation, "body" | "standard">,
) =>
  [accreditationBodyShortLabels[accreditation.body], accreditation.standard]
    .filter(Boolean)
    .join(" ");

// "12 Main Boulevard, Gulberg III, Lahore", as bookings copy it.
export const formatBranchAddress = (
  branch: Pick<LabBranch, "streetAddress" | "area" | "city">,
) => `${branch.streetAddress}, ${branch.area}, ${branch.city}`;

// A Google Maps link: the pin when the lab set one, otherwise the address.
// Needs no API key and opens the Maps app on phones.
export function branchMapUrl(
  branch: Pick<
    LabBranch,
    "streetAddress" | "area" | "city" | "latitude" | "longitude"
  >,
) {
  const query =
    branch.latitude !== null && branch.longitude !== null
      ? `${branch.latitude},${branch.longitude}`
      : formatBranchAddress(branch);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// "31.5204, 74.3587" as Google Maps shows it, or null when blank. Undefined
// when it can't be read.
export function parseCoordinates(
  value: string,
): { latitude: number; longitude: number } | null | undefined {
  const text = value.trim();
  if (text === "") return null;
  const match = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(
    text,
  );
  if (!match) return undefined;
  const round = (number: number) => Math.round(number * 1e6) / 1e6;
  return {
    latitude: round(Number(match[1])),
    longitude: round(Number(match[2])),
  };
}

export const formatCoordinates = (
  branch: Pick<LabBranch, "latitude" | "longitude">,
) =>
  branch.latitude !== null && branch.longitude !== null
    ? `${branch.latitude}, ${branch.longitude}`
    : "";

export const labProfileErrorMessages: Record<string, string> = {
  not_lab: "Only lab accounts can edit a lab profile.",
  not_permitted: "Only the lab admin can change the lab's profile.",
  second_factor_required:
    "Confirm it's you with your authenticator app, then try again.",
  name_locked:
    "Your lab's name was checked against its licence. Contact support to change it.",
  invalid_lab_details: "Some of these details aren't valid. Please check them.",
  invalid_schedule: "Some of these hours aren't valid. Please check them.",
  overlapping_hours: "Time ranges on the same day can't overlap.",
  no_branch_hours:
    "Add opening hours before listing this branch, or unlist it for now.",
  too_many_branches: `A lab can have up to ${MAX_BRANCHES} branches.`,
  branch_not_found: "That branch isn't in your list any more. Reload the page.",
  branch_name_taken: "You already have a branch with that name.",
  invalid_branch_details:
    "Some of these details aren't valid. Please check them.",
  branch_has_bookings:
    "Patients have visits booked at this branch. Unlist it instead, so no new visits come in.",
  accreditation_expired: "That accreditation has expired.",
  too_many_accreditations: `A lab can list up to ${MAX_ACCREDITATIONS} accreditations.`,
  accreditation_not_found:
    "That accreditation isn't in your list any more. Reload the page.",
  accreditation_exists: "That certificate is already in your list.",
  invalid_accreditation:
    "Some of these details aren't valid. Please check them.",
};

export const accreditationReviewErrorMessages: Record<string, string> = {
  not_admin: "Only admins can review accreditations.",
  invalid_decision: "Choose approve or reject.",
  note_required: "Tell the lab why, so they can fix it.",
  accreditation_not_found: "That accreditation was removed by the lab.",
  already_reviewed: "Someone has already reviewed this accreditation.",
  details_changed:
    "The lab changed these details while you were looking. Reload and check again.",
};

export const accreditationReviewCopy = {
  approved: {
    trigger: "Approve",
    title: "Approve this accreditation?",
    description:
      "Only approve after finding this number, the lab's name and the date on the accrediting body's list. It shows on the lab's page until it expires.",
    confirm: "Approve",
    pending: "Approving…",
  },
  rejected: {
    trigger: "Reject",
    title: "Reject this accreditation?",
    description:
      "It stays off the lab's page. The lab can correct it and send it again.",
    confirm: "Reject",
    pending: "Rejecting…",
    noteLabel: "Reason, shown to the lab",
  },
} as const;
