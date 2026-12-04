import { SearchXIcon } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/shared/empty-state";
import { PanelCard } from "@/components/shared/panel-card";
import { verifyDocument } from "@/features/verification/data/verify-document";
import { VerificationResult } from "@/features/verification/components/verification-result";
import { VerifyCodeForm } from "@/features/verification/components/verify-code-form";
import {
  formatVerificationCode,
  normalizeVerificationCode,
  verifyRoutes,
} from "@/features/verification/lib/verification-code";
import {
  isIpRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";

// The code is a key to a patient's document: keep the page out of search
// results and the address out of the referrer (next.config.ts).
export const metadata: Metadata = {
  title: "Check result",
  robots: { index: false, follow: false },
};

export default async function VerifyCodePage({
  params,
}: PageProps<"/verify/[code]">) {
  const { code } = await params;
  const normalized = normalizeVerificationCode(code);
  if (!normalized) {
    redirect(
      `${verifyRoutes.home}?code=${encodeURIComponent(code.slice(0, 20))}`,
    );
  }
  // One spelling per code, so a misread letter lands on the same page.
  if (code !== formatVerificationCode(normalized)) {
    redirect(verifyRoutes.code(normalized));
  }

  const limited = await isIpRateLimited(rateLimits.verifyIp);
  const document = limited ? null : await verifyDocument(normalized);

  return (
    <div className="mx-auto grid w-full max-w-lg gap-6 px-4 py-12 sm:py-16">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Check result</h1>
        <p className="font-mono text-sm text-muted-foreground">
          {formatVerificationCode(normalized)}
        </p>
      </div>
      <PanelCard title="What this code is">
        <div className="p-5">
          {limited ? (
            <p role="alert" className="text-sm text-destructive">
              {RATE_LIMITED_MESSAGE}
            </p>
          ) : document ? (
            <VerificationResult document={document} />
          ) : (
            <EmptyState
              icon={SearchXIcon}
              title="No document has this code"
              description="Check the code against the paper. A prescription, certificate or lab report whose code isn't found here wasn't issued through MedEase, or is no longer on record."
            />
          )}
        </div>
      </PanelCard>
      <PanelCard title="Check another">
        <div className="p-5">
          <VerifyCodeForm />
        </div>
      </PanelCard>
    </div>
  );
}
