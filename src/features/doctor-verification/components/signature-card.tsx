import { PanelCard } from "@/components/shared/panel-card";
import { SignatureImage } from "@/components/shared/signature-image";
import { StatusBadge } from "@/components/shared/status-badge";
import { SignatureUploadForm } from "@/features/doctor-verification/components/signature-upload-form";
import type { DoctorVerification } from "@/features/doctor-verification/data/verification";
import { getOwnSignatureLinks } from "@/features/doctor-verification/data/verification";

// The signature printed on prescriptions, and a new one waiting for a check.
export async function SignatureCard({
  verification,
}: {
  verification: DoctorVerification;
}) {
  const { signature, status } = verification;
  const links = await getOwnSignatureLinks(signature);
  const approved = status === "approved";

  return (
    <PanelCard
      title="Signature"
      description="Printed on your prescriptions once our team has checked it."
    >
      <div className="grid gap-4 p-5 text-sm">
        {links.current && approved && (
          <div className="grid gap-2">
            <p className="text-xs text-muted-foreground">
              On your prescriptions
            </p>
            <SignatureImage url={links.current} />
          </div>
        )}
        {links.pending && (
          <div className="grid gap-2">
            <div className="flex items-center gap-2">
              <p className="text-xs text-muted-foreground">
                {approved ? "New signature" : "Sent with your documents"}
              </p>
              <StatusBadge tone="info">In review</StatusBadge>
            </div>
            <SignatureImage url={links.pending} />
          </div>
        )}
        {approved && !signature.path && !signature.pendingPath && (
          <p className="text-muted-foreground">
            Your prescriptions print without a signature until you add one.
          </p>
        )}
        {signature.note && (
          <p className="rounded-xl bg-muted px-4 py-3">
            <span className="font-medium">From our team: </span>
            {signature.note}
          </p>
        )}
        {status !== "rejected" && (
          <SignatureUploadForm
            hasSignature={Boolean(signature.path ?? signature.pendingPath)}
          />
        )}
      </div>
    </PanelCard>
  );
}
