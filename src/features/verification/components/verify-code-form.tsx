import { SearchCheckIcon } from "lucide-react";
import Form from "next/form";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { verifyRoutes } from "@/features/verification/lib/verification-code";

type VerifyCodeFormProps = {
  defaultValue?: string;
  error?: string;
};

// Typing the code printed under the QR code. The page it opens reads it
// from the address, so this works without JavaScript.
export function VerifyCodeForm({ defaultValue, error }: VerifyCodeFormProps) {
  return (
    <Form action={verifyRoutes.home} className="grid gap-1.5">
      <Label htmlFor="verify-code">Verification code</Label>
      <div className="flex gap-2">
        <Input
          id="verify-code"
          name="code"
          defaultValue={defaultValue}
          required
          maxLength={20}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX"
          aria-invalid={Boolean(error)}
          aria-describedby="verify-code-hint"
          className="h-9 font-mono uppercase"
        />
        <Button type="submit" className="h-9 gap-1.5">
          <SearchCheckIcon aria-hidden />
          Check
        </Button>
      </div>
      <p
        id="verify-code-hint"
        className={
          error ? "text-xs text-destructive" : "text-xs text-muted-foreground"
        }
      >
        {error ??
          "It's printed at the bottom of the prescription, certificate or lab report."}
      </p>
    </Form>
  );
}
