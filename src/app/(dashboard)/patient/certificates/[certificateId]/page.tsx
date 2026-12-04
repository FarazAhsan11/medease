import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { PrintButton } from "@/components/shared/print-button";
import { patientRoutes } from "@/config/routes";
import { CertificateDocument } from "@/features/certificates/components/certificate-document";
import { getCertificate } from "@/features/certificates/data/certificates";
import { certificateKindLabels } from "@/features/certificates/lib/certificates";
import { requireRole } from "@/lib/auth/session";
import { formatDate } from "@/lib/datetime";

export const metadata: Metadata = {
  title: "Medical certificate",
};

export default async function PatientCertificatePage({
  params,
}: PageProps<"/patient/certificates/[certificateId]">) {
  const user = await requireRole("patient");
  const { certificateId } = await params;

  const certificate = await getCertificate(certificateId);
  if (!certificate || certificate.patientId !== user.id) notFound();

  return (
    <>
      <div className="grid gap-4 print:hidden">
        <BackLink href={patientRoutes.prescriptions}>
          Back to prescriptions
        </BackLink>
        <DashboardPageHeader
          title={certificateKindLabels[certificate.kind]}
          description={`From ${certificate.doctorName} on ${formatDate(certificate.issuedAt, certificate.timezone)}. Print it or show it on your phone; its code lets an employer or school check it.`}
          actions={<PrintButton />}
        />
      </div>
      <CertificateDocument certificate={certificate} />
    </>
  );
}
