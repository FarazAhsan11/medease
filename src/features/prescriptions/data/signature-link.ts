import "server-only";

import { DOCUMENTS_BUCKET } from "@/features/doctor-verification/lib/document-rules";
import { DOCUMENT_LINK_SECONDS } from "@/features/doctor-verification/lib/doctor-documents";
import type { Prescription } from "@/features/prescriptions/lib/prescriptions";
import { createAdminClient } from "@/lib/supabase/admin";

// A short-lived link to the signature a prescription was issued with. The
// file is in the doctor's private folder, so this signs it with the secret
// key; the caller must have read the prescription on the reader's own
// session first, which is the permission check.
export async function getSignatureLink(prescription: Prescription | undefined) {
  if (!prescription) return null;
  const path = prescription.doctorSignaturePath;
  if (!path?.startsWith(`${prescription.doctorId}/signature-`)) return null;

  const { data } = await createAdminClient()
    .storage.from(DOCUMENTS_BUCKET)
    .createSignedUrl(path, DOCUMENT_LINK_SECONDS);
  return data?.signedUrl ?? null;
}
