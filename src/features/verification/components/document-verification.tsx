import { siteConfig } from "@/config/site";
import {
  formatVerificationCode,
  verifyRoutes,
} from "@/features/verification/lib/verification-code";
import { getSiteUrl } from "@/lib/env.server";
import { qrCodeSvg } from "@/lib/qr-code.server";

type DocumentVerificationProps = {
  code: string;
  // "prescription" or "certificate", for the sentence.
  noun: string;
};

// The footer of a printed prescription or certificate: a QR code and the
// address and code to type, so a pharmacy or employer can check it's genuine
// and still valid (RX-03, RX-05).
export function DocumentVerification({
  code,
  noun,
}: DocumentVerificationProps) {
  const site = getSiteUrl();
  const svg = qrCodeSvg(`${site}${verifyRoutes.code(code)}`);

  return (
    <footer className="flex items-center gap-4 border-t pt-4 text-xs text-muted-foreground">
      <div
        role="img"
        aria-label={`QR code to check this ${noun}`}
        className="size-20 shrink-0 [&>svg]:size-full"
        // Our own markup from bwip-js, built from our own link.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="grid gap-1">
        <p>
          Issued electronically through {siteConfig.name}. To check this {noun}{" "}
          is genuine and still valid, scan the code or visit{" "}
          <span className="font-medium text-foreground">
            {new URL(site).host}
            {verifyRoutes.home}
          </span>{" "}
          and enter:
        </p>
        <p className="font-mono text-sm font-semibold tracking-wider text-foreground">
          {formatVerificationCode(code)}
        </p>
      </div>
    </footer>
  );
}
