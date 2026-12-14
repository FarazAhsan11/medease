import { z } from "zod";

import {
  documentKinds,
  documentRules,
  isAllowedFile,
  type StoredFileKind,
} from "@/features/doctor-verification/lib/document-rules";
import type { FormState } from "@/lib/form-state";
import { MB } from "@/lib/uploads/file-size";
import { signatureDecisions } from "@/features/doctor-verification/lib/verification";
import { reviewDecisions, submittedAtField } from "@/lib/verification";

// An empty file input still submits a nameless, zero-byte File.
function documentFile(kind: StoredFileKind) {
  const { label, maxMb, types } = documentRules[kind];

  return z.preprocess(
    (value) => (value instanceof File && value.size > 0 ? value : undefined),
    z
      .file()
      .max(maxMb * MB, `${label} must be ${maxMb} MB or smaller.`)
      .mime(
        Object.keys(types),
        `${label} must be a ${Object.values(types).join(", ")} file.`,
      )
      .optional(),
  );
}

// Checked in the browser, because the files never reach our server.
export const verificationDocumentsSchema = z
  .object({
    profilePhoto: documentFile("photo"),
    licenseDocument: documentFile("license"),
    degreeDocument: documentFile("degree"),
  })
  .refine(
    (files) =>
      files.profilePhoto || files.licenseDocument || files.degreeDocument,
    { message: "Choose at least one file.", path: ["licenseDocument"] },
  );

// Checked in the browser too.
export const signatureFileSchema = z.object({
  signature: z.preprocess(
    (value) => (value instanceof File && value.size > 0 ? value : undefined),
    z
      .file({ error: "Choose an image of your signature." })
      .max(
        documentRules.signature.maxMb * MB,
        "Signature must be 1 MB or smaller.",
      )
      .mime(
        Object.keys(documentRules.signature.types),
        "Signature must be a PNG, JPG or WebP image.",
      ),
  ),
});

const documentKind = z.enum(documentKinds);

export const requestedUploadsSchema = z
  .array(
    z
      .object({ kind: documentKind, type: z.string(), size: z.number() })
      .refine(({ kind, type, size }) => isAllowedFile(kind, type, size)),
  )
  .min(1)
  .max(documentKinds.length);

export const uploadedDocumentsSchema = z
  .array(z.object({ kind: documentKind, path: z.string().max(300) }))
  .min(1)
  .max(documentKinds.length);

export type DocumentUpload = {
  kind: StoredFileKind;
  path: string;
  token: string;
};

export type PreparedUploadsState = FormState & { uploads?: DocumentUpload[] };

export const reviewDoctorSchema = z
  .object({
    doctorId: z.uuid(),
    submittedAt: submittedAtField,
    decision: z.enum(reviewDecisions),
    note: z.string().trim().max(500, "Use 500 characters or fewer.").optional(),
  })
  .refine(({ decision, note }) => decision === "approved" || note, {
    message: "Tell the doctor what's needed.",
    path: ["note"],
  });

export const reviewSignatureSchema = z
  .object({
    doctorId: z.uuid(),
    submittedAt: submittedAtField,
    decision: z.enum(signatureDecisions),
    note: z.string().trim().max(500, "Use 500 characters or fewer.").optional(),
  })
  .refine(({ decision, note }) => decision === "approved" || note, {
    message: "Tell the doctor what's wrong with it.",
    path: ["note"],
  });
