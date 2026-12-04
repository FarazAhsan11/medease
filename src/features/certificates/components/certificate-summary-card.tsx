import Link from "next/link";

import { CertificateStatusBadge } from "@/features/certificates/components/certificate-status-badge";
import {
  certificateKindLabels,
  describeCertificatePeriod,
  type Certificate,
} from "@/features/certificates/lib/certificates";
import { formatDate } from "@/lib/datetime";

type CertificateSummaryCardProps = {
  certificate: Certificate;
  // Where the full certificate is; plain text when the reader is already there.
  href?: string;
  // The patient sees who it's from; the doctor sees why it was cancelled.
  viewer: "patient" | "doctor";
};

export function CertificateSummaryCard({
  certificate,
  href,
  viewer,
}: CertificateSummaryCardProps) {
  const title = certificateKindLabels[certificate.kind];

  return (
    <div className="grid gap-1 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {href ? (
          <Link href={href} className="text-sm font-semibold hover:underline">
            {title}
          </Link>
        ) : (
          <p className="text-sm font-semibold">{title}</p>
        )}
        <CertificateStatusBadge status={certificate.status} />
      </div>
      <p className="text-sm text-muted-foreground">
        {describeCertificatePeriod(certificate)}
      </p>
      <p className="text-xs text-muted-foreground">
        {viewer === "patient"
          ? `${certificate.careRecipientName} · ${certificate.doctorName} · ${formatDate(certificate.issuedAt, certificate.timezone)}`
          : certificate.cancellationReason
            ? `Cancelled: ${certificate.cancellationReason}`
            : `Issued ${formatDate(certificate.issuedAt, certificate.timezone)}`}
      </p>
    </div>
  );
}
