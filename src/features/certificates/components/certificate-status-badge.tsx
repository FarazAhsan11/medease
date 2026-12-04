import { StatusBadge } from "@/components/shared/status-badge";
import type { CertificateStatus } from "@/features/certificates/lib/certificates";

export function CertificateStatusBadge({
  status,
}: {
  status: CertificateStatus;
}) {
  return status === "active" ? (
    <StatusBadge tone="success">Valid</StatusBadge>
  ) : (
    <StatusBadge tone="danger">Cancelled</StatusBadge>
  );
}
