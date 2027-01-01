"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { DOCUMENTS_BUCKET } from "@/features/doctor-verification/lib/document-rules";
import { isAcceptableUpload } from "@/features/doctor-verification/lib/doctor-documents";
import { getSessionUser } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const UPLOAD_FAILED_MESSAGE =
  "Your signature didn't upload correctly. Please try again.";

// Runs after the browser has uploaded the file: checks it, records it as
// checked and saves it through save_doctor_signature, then deletes the
// unchecked signature it replaces. The new file is deleted if anything fails.
export const saveSignature = withFormErrors<FormState, unknown>(
  async (_previousState, input) => {
    const parsed = z.object({ path: z.string().max(300) }).safeParse(input);
    if (!parsed.success) {
      return formError("We couldn't save your signature. Please try again.");
    }

    const user = await getSessionUser();
    if (user?.role !== "doctor") {
      return formError("Only doctors can upload a signature.", "not_doctor");
    }

    // The file isn't deleted here: the path comes from the browser and could
    // name one already reviewed. A new upload can't get this far, because its
    // link counts against a limit of the same size.
    if (await isRateLimited(rateLimits.verificationUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const { path } = parsed.data;
    const admin = createAdminClient();
    const files = admin.storage.from(DOCUMENTS_BUCKET);
    // Only ever delete inside the doctor's own folder.
    const discard = (file: string | null) =>
      file?.startsWith(`${user.id}/signature-`)
        ? files.remove([file])
        : undefined;

    if (!(await isAcceptableUpload(admin, user.id, "signature", path))) {
      await discard(path);
      return formError(UPLOAD_FAILED_MESSAGE, "invalid_upload");
    }

    const checked = await admin.rpc("mark_upload_checked", {
      p_bucket: DOCUMENTS_BUCKET,
      p_path: path,
      p_owner_id: user.id,
    });
    if (checked.error) {
      await discard(path);
      return databaseErrorState(checked.error, {}, "Recording a signature");
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("save_doctor_signature", {
      p_path: path,
    });
    if (error) {
      await discard(path);
      return databaseErrorState(
        error,
        {
          verification_closed:
            "Your account wasn't approved, so you can't add a signature. Please contact support.",
          invalid_path: UPLOAD_FAILED_MESSAGE,
          upload_not_checked: UPLOAD_FAILED_MESSAGE,
        },
        "Saving a signature",
      );
    }

    await discard(data as string | null);

    refresh();
    return {
      status: "success",
      message: "Signature sent. Our team will check it.",
    };
  },
);
