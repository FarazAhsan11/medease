import { patientRoutes } from "@/config/routes";
import { CertificateSummaryCard } from "@/features/certificates/components/certificate-summary-card";
import type { Certificate } from "@/features/certificates/lib/certificates";

// The patient's medical certificates, newest first, each opening its
// printable page. Nothing shows until a doctor has issued one.
export function PatientCertificates({
  certificates,
}: {
  certificates: Certificate[];
}) {
  if (certificates.length === 0) return null;

  return (
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">Medical certificates</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {certificates.map((certificate) => (
          <CertificateSummaryCard
            key={certificate.id}
            certificate={certificate}
            href={patientRoutes.certificate(certificate.id)}
            viewer="patient"
          />
        ))}
      </div>
    </section>
  );
}
