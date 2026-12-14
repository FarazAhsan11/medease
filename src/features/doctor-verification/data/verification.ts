import "server-only";

import { cache } from "react";

import {
  DOCUMENTS_BUCKET,
  type DocumentKind,
} from "@/features/doctor-verification/lib/document-rules";
import { DOCUMENT_LINK_SECONDS } from "@/features/doctor-verification/lib/doctor-documents";
import type {
  DoctorDocuments,
  DoctorSignature,
} from "@/features/doctor-verification/lib/verification";
import type { VerificationStatus } from "@/lib/verification";
import { createClient } from "@/lib/supabase/server";

export type DoctorVerification = {
  status: VerificationStatus;
  note: string | null;
  documents: DoctorDocuments;
  paths: Record<DocumentKind, string | null>;
  signature: DoctorSignature;
  hasHours: boolean;
};

type VerificationRow = {
  verification_status: VerificationStatus;
  verification_note: string | null;
  photo_path: string | null;
  license_document_path: string | null;
  degree_path: string | null;
  signature_path: string | null;
  pending_signature_path: string | null;
  signature_submitted_at: string | null;
  signature_note: string | null;
};

// The signed-in doctor's own status (row level security allows only that).
export const getDoctorVerification = cache(
  async (doctorId: string): Promise<DoctorVerification | null> => {
    const supabase = await createClient();
    const [profile, hours] = await Promise.all([
      supabase
        .from("doctor_profiles")
        .select(
          "verification_status, verification_note, photo_path, license_document_path, degree_path, signature_path, pending_signature_path, signature_submitted_at, signature_note",
        )
        .eq("id", doctorId)
        .maybeSingle<VerificationRow>(),
      supabase
        .from("doctor_availability")
        .select("id", { count: "exact", head: true })
        .eq("doctor_id", doctorId),
    ]);

    if (profile.error) {
      throw new Error(`doctor_profiles: ${profile.error.message}`);
    }
    if (hours.error) {
      throw new Error(`doctor_availability: ${hours.error.message}`);
    }
    if (!profile.data) return null;

    return {
      status: profile.data.verification_status,
      note: profile.data.verification_note,
      documents: {
        photo: Boolean(profile.data.photo_path),
        license: Boolean(profile.data.license_document_path),
        degree: Boolean(profile.data.degree_path),
        signature: Boolean(
          profile.data.signature_path ?? profile.data.pending_signature_path,
        ),
      },
      paths: {
        photo: profile.data.photo_path,
        license: profile.data.license_document_path,
        degree: profile.data.degree_path,
      },
      signature: {
        path: profile.data.signature_path,
        pendingPath: profile.data.pending_signature_path,
        submittedAt: profile.data.signature_submitted_at,
        note: profile.data.signature_note,
      },
      hasHours: (hours.count ?? 0) > 0,
    };
  },
);

// Short-lived links to the doctor's own signatures, on their own session
// (storage lets a doctor read their own folder).
export async function getOwnSignatureLinks(signature: DoctorSignature) {
  const files = (await createClient()).storage.from(DOCUMENTS_BUCKET);
  const sign = async (path: string | null) =>
    path
      ? ((await files.createSignedUrl(path, DOCUMENT_LINK_SECONDS)).data
          ?.signedUrl ?? null)
      : null;

  const [current, pending] = await Promise.all([
    sign(signature.path),
    sign(signature.pendingPath),
  ]);
  return { current, pending };
}
