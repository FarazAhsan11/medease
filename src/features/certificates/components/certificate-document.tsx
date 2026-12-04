import { CircleAlertIcon } from "lucide-react";

import { CertificateStatusBadge } from "@/features/certificates/components/certificate-status-badge";
import {
  certificateKindLabels,
  describeCertificatePeriod,
  type Certificate,
} from "@/features/certificates/lib/certificates";
import { DocumentVerification } from "@/features/verification/components/document-verification";
import { formatDate, formatDateKey, formatDateTime } from "@/lib/datetime";

// The certificate's statement, in the words printed on it.
function statement(certificate: Certificate) {
  const name = certificate.careRecipientName;
  const seen = formatDateKey(certificate.assessedOn);
  if (certificate.kind === "fitness") {
    return `I assessed ${name} by video consultation on ${seen}. In my opinion they are fit to resume work or study from ${formatDateKey(certificate.startsOn)}.`;
  }
  return `I assessed ${name} by video consultation on ${seen}. In my opinion they are not fit for work or study from ${formatDateKey(certificate.startsOn)} to ${formatDateKey(certificate.endsOn ?? certificate.startsOn)}, both days included.`;
}

type CertificateDocumentProps = {
  certificate: Certificate;
};

// The full certificate, laid out to print cleanly on one page (RX-05).
export function CertificateDocument({ certificate }: CertificateDocumentProps) {
  const { timezone } = certificate;

  return (
    <article className="rounded-2xl border bg-card print:rounded-none print:border-0">
      {certificate.status === "cancelled" && (
        <div className="flex gap-3 border-b bg-destructive/10 px-5 py-4 text-sm text-destructive sm:px-8">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-medium">
              Cancelled
              {certificate.cancelledAt &&
                ` on ${formatDate(certificate.cancelledAt, timezone)}`}
              . It&apos;s no longer valid, and its code shows that.
            </p>
            {certificate.cancellationReason && (
              <p className="mt-1">Reason: {certificate.cancellationReason}</p>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-6 p-5 sm:p-8">
        <header className="flex flex-col gap-4 border-b pb-6 sm:flex-row sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {certificate.doctorName}
            </h2>
            <p className="text-sm text-muted-foreground">
              {certificate.doctorSpecialization}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              PMDC number: {certificate.doctorLicense}
            </p>
            <p className="text-xs text-muted-foreground">
              {certificate.clinicAddress}
            </p>
          </div>
          <div className="shrink-0 sm:text-right">
            <div className="flex items-center gap-2 sm:justify-end">
              <p className="text-sm font-semibold">Medical certificate</p>
              <CertificateStatusBadge status={certificate.status} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Issued {formatDateTime(certificate.issuedAt, timezone)}
            </p>
          </div>
        </header>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Patient</dt>
            <dd className="font-medium">{certificate.careRecipientName}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Certificate</dt>
            <dd className="font-medium">
              {certificateKindLabels[certificate.kind]}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Seen on</dt>
            <dd className="font-medium">
              {formatDateKey(certificate.assessedOn)} (video consultation)
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              {certificate.kind === "sick_leave"
                ? "Unfit for work or study"
                : "Fit to resume"}
            </dt>
            <dd className="font-medium">
              {describeCertificatePeriod(certificate)}
            </dd>
          </div>
        </dl>

        <p className="text-sm">{statement(certificate)}</p>

        {certificate.remark && (
          <section className="rounded-xl bg-muted p-4 text-sm">
            <h3 className="text-xs font-medium text-muted-foreground">
              Remark
            </h3>
            <p className="mt-1 whitespace-pre-line">{certificate.remark}</p>
          </section>
        )}

        <DocumentVerification
          code={certificate.verificationCode}
          noun="certificate"
        />
      </div>
    </article>
  );
}
