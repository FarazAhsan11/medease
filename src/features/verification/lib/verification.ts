import type { MedicineForm } from "@/features/prescriptions/lib/prescriptions";

// What the public /verify page may show about a prescription, certificate or
// lab report: enough to match the paper, never a full name, diagnosis, result,
// dosing or remark.
export type VerifiedMedicine = {
  medicine: string;
  strength: string | null;
  form: MedicineForm;
};

type Status = "active" | "replaced" | "cancelled";

type VerifiedBase = {
  status: Status;
  issuedAt: string;
  timezone: string;
  patientInitials: string;
};

type DoctorDocument = VerifiedBase & {
  cancelledAt: string | null;
  doctorName: string;
  doctorSpecialization: string;
  doctorLicense: string;
};

export type VerifiedDocument =
  | (DoctorDocument & { kind: "prescription"; medicines: VerifiedMedicine[] })
  | (DoctorDocument & {
      kind: "certificate";
      certificateKind: "sick_leave" | "fitness";
      // Clinic-time date keys.
      assessedOn: string;
      startsOn: string;
      endsOn: string | null;
    })
  | (VerifiedBase & {
      // LAB-12. Released reports only; a correction replaces, never cancels.
      kind: "lab_report";
      labName: string;
      // Null for reports released before sign-off (LAB-17) existed.
      signerName: string | null;
      signerTitle: string | null;
      isCorrection: boolean;
      tests: string[];
    });

export type VerifiedDocumentRow = {
  kind: VerifiedDocument["kind"];
  status: Status;
  issued_at: string;
  cancelled_at: string | null;
  timezone: string;
  patient_initials: string;
  doctor_name?: string;
  doctor_specialization?: string;
  doctor_license?: string;
  medicines?: VerifiedMedicine[];
  certificate_kind?: "sick_leave" | "fitness";
  assessed_on?: string;
  starts_on?: string;
  ends_on?: string | null;
  lab_name?: string;
  signer_name?: string | null;
  signer_title?: string | null;
  is_correction?: boolean;
  tests?: string[];
};

export function toVerifiedDocument(row: VerifiedDocumentRow): VerifiedDocument {
  const base: VerifiedBase = {
    status: row.status,
    issuedAt: row.issued_at,
    timezone: row.timezone,
    patientInitials: row.patient_initials,
  };
  if (row.kind === "lab_report") {
    return {
      ...base,
      kind: "lab_report",
      labName: row.lab_name ?? "",
      signerName: row.signer_name ?? null,
      signerTitle: row.signer_title ?? null,
      isCorrection: row.is_correction ?? false,
      tests: row.tests ?? [],
    };
  }
  const doctor: DoctorDocument = {
    ...base,
    cancelledAt: row.cancelled_at,
    doctorName: row.doctor_name ?? "",
    doctorSpecialization: row.doctor_specialization ?? "",
    doctorLicense: row.doctor_license ?? "",
  };
  return row.kind === "prescription"
    ? { ...doctor, kind: "prescription", medicines: row.medicines ?? [] }
    : {
        ...doctor,
        kind: "certificate",
        certificateKind: row.certificate_kind ?? "sick_leave",
        assessedOn: row.assessed_on ?? "",
        startsOn: row.starts_on ?? "",
        endsOn: row.ends_on ?? null,
      };
}
