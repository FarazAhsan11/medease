import {
  getPasswordStrength,
  PASSWORD_HINT,
} from "@/features/auth/lib/password-strength";
import { cn } from "@/lib/utils";

const levelColor = [
  "bg-destructive",
  "bg-warning",
  "bg-success",
  "bg-success",
] as const;

type PasswordStrengthHintProps = {
  id: string;
  password: string;
};

export function PasswordStrengthHint({
  id,
  password,
}: PasswordStrengthHintProps) {
  const strength = getPasswordStrength(password);

  return (
    <div id={id} className="grid gap-1.5">
      {strength && (
        <div className="grid grid-cols-3 gap-1" aria-hidden>
          {[1, 2, 3].map((segment) => (
            <span
              key={segment}
              className={cn(
                "h-1 rounded-full",
                segment <= Math.max(strength.level, 1)
                  ? levelColor[strength.level]
                  : "bg-muted",
              )}
            />
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {strength ? strength.label : PASSWORD_HINT}
      </p>
    </div>
  );
}
