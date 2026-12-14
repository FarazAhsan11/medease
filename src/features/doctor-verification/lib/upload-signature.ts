import { prepareSignatureUpload } from "@/features/doctor-verification/actions/prepare-signature-upload";
import { saveSignature } from "@/features/doctor-verification/actions/save-signature";
import { DOCUMENTS_BUCKET } from "@/features/doctor-verification/lib/document-rules";
import { signatureFileSchema } from "@/features/doctor-verification/schemas/verification";
import {
  formError,
  initialFormState,
  validationError,
  type FormState,
} from "@/lib/form-state";
import { createClient } from "@/lib/supabase/client";

// Runs in the browser: gets a signed link, uploads straight to Storage, then
// asks the server to check and save what arrived.
export async function uploadSignature(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = signatureFileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return validationError(parsed.error);

  const { signature } = parsed.data;
  const prepared = await prepareSignatureUpload(initialFormState, {
    type: signature.type,
    size: signature.size,
  });
  const upload = prepared.uploads?.[0];
  if (!upload) return prepared;

  const { error } = await createClient()
    .storage.from(DOCUMENTS_BUCKET)
    .uploadToSignedUrl(upload.path, upload.token, signature, {
      contentType: signature.type,
    });
  if (error) {
    return formError(
      "We couldn't upload your signature. Check your connection and try again.",
      "upload_failed",
    );
  }

  return saveSignature(initialFormState, { path: upload.path });
}
