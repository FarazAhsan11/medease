import type { MedicineForm } from "@/features/prescriptions/lib/prescriptions";

// What the public /verify page may show about a prescription or certificate:
// enough to match the paper, never a full name, diagnosis, dosing or remark.
export type VerifiedMedicine = {
  medicine: string;
  strength: string | null;
  form: MedicineForm;
};

type VerifiedBase = {
  status: "active" | "replaced" | "cancelled";
  issuedAt: string;
  cancelledAt: string | null;
  timezone: string;
  doctorName: string;
  doctorSpecialization: string;
  doctorLicense: string;
  patientInitials: string;
};

export type VerifiedDocument =
  | (VerifiedBase & { kind: "prescription"; medicines: VerifiedMedicine[] })
  | (VerifiedBase & {
      kind: "certificate";
      certificateKind: "sick_leave" | "fitness";
      // Clinic-time date keys.
      assessedOn: string;
      startsOn: string;
      endsOn: string | null;
    });

export type VerifiedDocumentRow = {
  kind: "prescription" | "certificate";
  status: VerifiedBase["status"];
  issued_at: string;
  cancelled_at: string | null;
  timezone: string;
  doctor_name: string;
  doctor_specialization: string;
  doctor_license: string;
  patient_initials: string;
  medicines?: VerifiedMedicine[];
  certificate_kind?: "sick_leave" | "fitness";
  assessed_on?: string;
  starts_on?: string;
  ends_on?: string | null;
};

export function toVerifiedDocument(row: VerifiedDocumentRow): VerifiedDocument {
  const base: VerifiedBase = {
    status: row.status,
    issuedAt: row.issued_at,
    cancelledAt: row.cancelled_at,
    timezone: row.timezone,
    doctorName: row.doctor_name,
    doctorSpecialization: row.doctor_specialization,
    doctorLicense: row.doctor_license,
    patientInitials: row.patient_initials,
  };
  return row.kind === "prescription"
    ? { ...base, kind: "prescription", medicines: row.medicines ?? [] }
    : {
        ...base,
        kind: "certificate",
        certificateKind: row.certificate_kind ?? "sick_leave",
        assessedOn: row.assessed_on ?? "",
        startsOn: row.starts_on ?? "",
        endsOn: row.ends_on ?? null,
      };
}
