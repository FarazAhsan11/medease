import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PanelCard } from "@/components/shared/panel-card";
import { VerifyCodeForm } from "@/features/verification/components/verify-code-form";
import {
  normalizeVerificationCode,
  verifyRoutes,
} from "@/features/verification/lib/verification-code";

export const metadata: Metadata = {
  title: "Check a prescription, certificate or lab report",
  description:
    "Check that a prescription, medical certificate or lab report issued through MedEase is genuine and still valid.",
};

export default async function VerifyPage({
  searchParams,
}: PageProps<"/verify">) {
  const { code } = await searchParams;
  const typed = typeof code === "string" ? code.trim() : "";
  const normalized = typed ? normalizeVerificationCode(typed) : null;
  if (normalized) redirect(verifyRoutes.code(normalized));

  return (
    <div className="mx-auto grid w-full max-w-lg gap-6 px-4 py-12 sm:py-16">
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold">
          Check a prescription, certificate or lab report
        </h1>
        <p className="text-sm text-muted-foreground">
          Pharmacies, employers and doctors can check that a prescription or
          medical certificate from a MedEase doctor, or a lab report released
          through MedEase, is genuine and still current. Scan the QR code on it,
          or type its code.
        </p>
      </div>
      <PanelCard title="Enter the code">
        <div className="p-5">
          <VerifyCodeForm
            defaultValue={typed}
            error={
              typed
                ? "That isn't a valid code. It has 12 letters and numbers, like ABCD-2345-WXYZ."
                : undefined
            }
          />
        </div>
      </PanelCard>
    </div>
  );
}
