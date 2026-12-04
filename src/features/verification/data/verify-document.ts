import "server-only";

import {
  toVerifiedDocument,
  type VerifiedDocumentRow,
} from "@/features/verification/lib/verification";
import { createAdminClient } from "@/lib/supabase/admin";

// Looks up a printed code. verify_document is callable only with the secret
// key, so the per-address limit the page applies first can't be skipped by
// calling the API directly; it returns only what the page may show.
export async function verifyDocument(code: string) {
  const { data, error } = await createAdminClient().rpc("verify_document", {
    p_code: code,
  });
  if (error) throw new Error(`verify_document: ${error.message}`);
  return data ? toVerifiedDocument(data as VerifiedDocumentRow) : null;
}
