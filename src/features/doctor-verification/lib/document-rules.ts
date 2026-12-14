import { MB } from "@/lib/uploads/file-size";

export const DOCUMENTS_BUCKET = "doctor-documents";

export const documentKinds = ["photo", "license", "degree"] as const;

export type DocumentKind = (typeof documentKinds)[number];

// The signature is stored with the documents but sent and checked on its own.
export type StoredFileKind = DocumentKind | "signature";

// `types` maps each accepted file type to the extension it's stored with.
export const documentRules: Record<
  StoredFileKind,
  { label: string; maxMb: number; types: Record<string, string> }
> = {
  photo: {
    label: "Profile photo",
    maxMb: 2,
    types: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" },
  },
  license: {
    label: "License",
    maxMb: 5,
    types: {
      "application/pdf": "pdf",
      "image/jpeg": "jpg",
      "image/png": "png",
    },
  },
  degree: {
    label: "Degree",
    maxMb: 5,
    types: { "application/pdf": "pdf" },
  },
  // Kept in step with save_doctor_signature.
  signature: {
    label: "Signature",
    maxMb: 1,
    types: { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" },
  },
};

export function isAllowedFile(
  kind: StoredFileKind,
  type: string,
  size: number,
) {
  const rule = documentRules[kind];
  return type in rule.types && size > 0 && size <= rule.maxMb * MB;
}
