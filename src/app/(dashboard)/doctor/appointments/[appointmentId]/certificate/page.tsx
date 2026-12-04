import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { doctorRoutes } from "@/config/routes";
import { getAppointment } from "@/features/appointments/data/appointments";
import { CertificateWorkspace } from "@/features/certificates/components/certificate-workspace";
import { listAppointmentCertificates } from "@/features/certificates/data/certificates";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Medical certificate",
};

export default async function DoctorCertificatePage({
  params,
}: PageProps<"/doctor/appointments/[appointmentId]/certificate">) {
  const user = await requireRole("doctor");
  const { appointmentId } = await params;

  const appointment = await getAppointment(appointmentId);
  if (!appointment || appointment.doctorId !== user.id) notFound();
  const certificates = await listAppointmentCertificates(appointment.id);

  return (
    <>
      <div className="grid gap-4 print:hidden">
        <BackLink href={doctorRoutes.appointments}>
          Back to appointments
        </BackLink>
        <DashboardPageHeader
          title="Medical certificate"
          description="Sick leave or fitness to resume for this visit. The patient sees it as soon as you issue it, and anyone holding it can check its code."
        />
      </div>
      <CertificateWorkspace
        appointment={appointment}
        certificates={certificates}
      />
    </>
  );
}
