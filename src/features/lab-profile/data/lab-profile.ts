import "server-only";

import type {
  AccreditationBody,
  AccreditationStatus,
  BranchKind,
  LabAccreditation,
  LabBranch,
  LabDetails,
  LabSetup,
} from "@/features/lab-profile/lib/lab-profile";
import { PENDING_SHOWN } from "@/features/lab-profile/lib/lab-profile";
import { createClient } from "@/lib/supabase/server";
import type { WeeklyRange } from "@/lib/weekly-hours";

// The signed-in lab's own profile. Row level security limits every read to the
// caller's lab; the filters keep each query on the lab's key.

export type BranchRow = {
  id: string;
  name: string;
  kind: BranchKind;
  street_address: string;
  area: string;
  city: string;
  phone: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  listed?: boolean;
};

export type BranchHoursRow = {
  branch_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
};

type AccreditationRow = {
  id: string;
  body: AccreditationBody;
  standard: string;
  certificate_number: string;
  valid_until: string;
  status: AccreditationStatus;
  review_note: string | null;
  updated_at: string;
};

// numeric comes back as a string.
const toNumber = (value: number | string | null) =>
  value === null ? null : Number(value);

// "08:00:00" → "08:00"
const toTime = (value: string) => value.slice(0, 5);

export const BRANCH_COLUMNS =
  "id, name, kind, street_address, area, city, phone, latitude, longitude";

// Branches with their hours, in the order given.
export function toBranches(
  rows: BranchRow[],
  hours: BranchHoursRow[],
): LabBranch[] {
  const byBranch = new Map<string, WeeklyRange[]>();
  for (const row of hours) {
    const list = byBranch.get(row.branch_id) ?? [];
    list.push({
      weekday: row.weekday,
      start: toTime(row.start_time),
      end: toTime(row.end_time),
    });
    byBranch.set(row.branch_id, list);
  }

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    streetAddress: row.street_address,
    area: row.area,
    city: row.city,
    phone: row.phone,
    latitude: toNumber(row.latitude),
    longitude: toNumber(row.longitude),
    listed: row.listed ?? true,
    hours: byBranch.get(row.id) ?? [],
  }));
}

export async function getLabDetails(labId: string): Promise<LabDetails | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lab_profiles")
    .select("lab_name, contact_person, phone, about, verification_status")
    .eq("id", labId)
    .maybeSingle<{
      lab_name: string;
      contact_person: string;
      phone: string;
      about: string | null;
      verification_status: string;
    }>();

  if (error) throw new Error(`lab_profiles: ${error.message}`);
  if (!data) return null;

  return {
    name: data.lab_name,
    contactPerson: data.contact_person,
    phone: data.phone,
    about: data.about,
    nameLocked: !["pending", "needs_info"].includes(data.verification_status),
  };
}

export async function getLabBranches(labId: string): Promise<LabBranch[]> {
  const supabase = await createClient();
  const [branches, hours] = await Promise.all([
    supabase
      .from("lab_branches")
      .select(`${BRANCH_COLUMNS}, listed`)
      .eq("lab_id", labId)
      .order("name")
      .returns<BranchRow[]>(),
    supabase
      .from("lab_branch_hours")
      .select("branch_id, weekday, start_time, end_time")
      .eq("lab_id", labId)
      .order("weekday")
      .order("start_time")
      .returns<BranchHoursRow[]>(),
  ]);

  if (branches.error) throw new Error(`lab_branches: ${branches.error.message}`);
  if (hours.error) throw new Error(`lab_branch_hours: ${hours.error.message}`);

  return toBranches(branches.data ?? [], hours.data ?? []);
}

export async function getLabBranch(
  labId: string,
  branchId: string,
): Promise<LabBranch | null> {
  const supabase = await createClient();
  const [branch, hours] = await Promise.all([
    supabase
      .from("lab_branches")
      .select(`${BRANCH_COLUMNS}, listed`)
      .eq("lab_id", labId)
      .eq("id", branchId)
      .maybeSingle<BranchRow>(),
    supabase
      .from("lab_branch_hours")
      .select("branch_id, weekday, start_time, end_time")
      .eq("branch_id", branchId)
      .order("weekday")
      .order("start_time")
      .returns<BranchHoursRow[]>(),
  ]);

  if (branch.error) throw new Error(`lab_branches: ${branch.error.message}`);
  if (hours.error) throw new Error(`lab_branch_hours: ${hours.error.message}`);
  if (!branch.data) return null;

  return toBranches([branch.data], hours.data ?? [])[0];
}

const toAccreditation = (row: AccreditationRow): LabAccreditation => ({
  id: row.id,
  body: row.body,
  standard: row.standard,
  certificateNumber: row.certificate_number,
  validUntil: row.valid_until,
  status: row.status,
  reviewNote: row.review_note,
  updatedAt: row.updated_at,
});

const ACCREDITATION_COLUMNS =
  "id, body, standard, certificate_number, valid_until, status, review_note, updated_at";

// The lab's own, or, for an admin, any lab's.
export async function getLabAccreditations(
  labId: string,
): Promise<LabAccreditation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lab_accreditations")
    .select(ACCREDITATION_COLUMNS)
    .eq("lab_id", labId)
    .order("created_at")
    .returns<AccreditationRow[]>();

  if (error) throw new Error(`lab_accreditations: ${error.message}`);
  return (data ?? []).map(toAccreditation);
}

export async function getLabSetup(): Promise<LabSetup | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_lab_setup").maybeSingle<{
    verification_status: string;
    email_confirmed: boolean;
    branches: number;
    branches_with_hours: number;
    listed_tests: number;
    home_collection: boolean;
    accreditations: number;
    live: boolean;
  }>();

  if (error) throw new Error(`get_lab_setup: ${error.message}`);
  if (!data) return null;

  return {
    verificationStatus: data.verification_status,
    emailConfirmed: data.email_confirmed,
    branches: data.branches,
    branchesWithHours: data.branches_with_hours,
    listedTests: data.listed_tests,
    homeCollection: data.home_collection,
    accreditations: data.accreditations,
    live: data.live,
  };
}

export type PublicAccreditation = Pick<
  LabAccreditation,
  "id" | "body" | "standard" | "certificateNumber" | "validUntil"
>;

// Checked and in date, for the lab's public page. Readable signed out.
export async function getPublicAccreditations(
  labId: string,
): Promise<PublicAccreditation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lab_directory_accreditations")
    .select("id, body, standard, certificate_number, valid_until")
    .eq("lab_id", labId)
    .order("valid_until", { ascending: false })
    .returns<
      Pick<
        AccreditationRow,
        "id" | "body" | "standard" | "certificate_number" | "valid_until"
      >[]
    >();

  if (error) throw new Error(`lab_directory_accreditations: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    body: row.body,
    standard: row.standard,
    certificateNumber: row.certificate_number,
    validUntil: row.valid_until,
  }));
}

export type PendingAccreditation = Pick<
  LabAccreditation,
  "id" | "body" | "standard" | "certificateNumber" | "updatedAt"
> & { labId: string };

// Admins only: accreditations waiting for a check, longest waiting first.
export async function getPendingAccreditations(): Promise<
  PendingAccreditation[]
> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lab_accreditations")
    .select("id, lab_id, body, standard, certificate_number, updated_at")
    .eq("status", "pending")
    .order("updated_at")
    .limit(PENDING_SHOWN)
    .returns<
      (Pick<
        AccreditationRow,
        "id" | "body" | "standard" | "certificate_number" | "updated_at"
      > & { lab_id: string })[]
    >();

  if (error) throw new Error(`lab_accreditations: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    labId: row.lab_id,
    body: row.body,
    standard: row.standard,
    certificateNumber: row.certificate_number,
    updatedAt: row.updated_at,
  }));
}
