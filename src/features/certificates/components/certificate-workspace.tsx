import { ClockIcon, FileXIcon } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { PanelCard } from "@/components/shared/panel-card";
import { PrintButton } from "@/components/shared/print-button";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { CancelCertificateDialog } from "@/features/certificates/components/cancel-certificate-dialog";
import { CertificateDocument } from "@/features/certificates/components/certificate-document";
import { CertificateForm } from "@/features/certificates/components/certificate-form";
import { CertificateSummaryCard } from "@/features/certificates/components/certificate-summary-card";
import {
  certificateBlockMessages,
  certificateDateRanges,
  getCertificateBlock,
  type Certificate,
} from "@/features/certificates/lib/certificates";
import { PrescriptionAppointmentCard } from "@/features/prescriptions/components/prescription-appointment-card";

type CertificateWorkspaceProps = {
  appointment: Appointment;
  // The appointment's certificates, newest first; at most one active.
  certificates: Certificate[];
};

// The doctor's certificate page for one appointment: issue one, or print or
// cancel the active one (RX-05).
export function CertificateWorkspace({
  appointment,
  certificates,
}: CertificateWorkspaceProps) {
  const active = certificates.find((item) => item.status === "active");
  const cancelled = certificates.filter((item) => item.status === "cancelled");
  const block = getCertificateBlock(appointment);

  return (
    <>
      <PrescriptionAppointmentCard appointment={appointment} />

      {active ? (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
            <PrintButton />
            <CancelCertificateDialog
              certificateId={active.id}
              patientName={appointment.careRecipientName}
            />
          </div>
          <CertificateDocument certificate={active} />
        </div>
      ) : block ? (
        <EmptyState
          icon={block === "not_started" ? ClockIcon : FileXIcon}
          title={
            block === "not_started"
              ? "Not yet"
              : "This appointment can't have a certificate"
          }
          description={certificateBlockMessages[block]}
        />
      ) : (
        <PanelCard
          title="Issue a medical certificate"
          description="Dates are in the clinic's timezone."
          className="print:hidden"
        >
          <div className="p-5">
            <CertificateForm
              appointmentId={appointment.id}
              {...certificateDateRanges(appointment)}
            />
          </div>
        </PanelCard>
      )}

      {cancelled.length > 0 && (
        <section className="grid gap-3 print:hidden">
          <h2 className="text-base font-semibold">Cancelled certificates</h2>
          {cancelled.map((certificate) => (
            <CertificateSummaryCard
              key={certificate.id}
              certificate={certificate}
              viewer="doctor"
            />
          ))}
        </section>
      )}
    </>
  );
}
