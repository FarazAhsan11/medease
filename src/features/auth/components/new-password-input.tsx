"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";

import { PasswordInput } from "@/features/auth/components/password-input";
import { PasswordStrengthHint } from "@/features/auth/components/password-strength-hint";

type NewPasswordInputProps = Omit<
  ComponentProps<typeof PasswordInput>,
  "autoComplete" | "id"
> & { id: string };

// A password field for choosing a new password, with a live strength hint.
// Use it in a FormField without its own hint.
export function NewPasswordInput({
  id,
  onChange,
  ...props
}: NewPasswordInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const hintId = `${id}-strength`;

  // A form reset after saving clears the field without an input event.
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const clear = () => setPassword("");
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, []);

  return (
    <>
      <PasswordInput
        ref={ref}
        id={id}
        autoComplete="new-password"
        {...props}
        aria-describedby={[props["aria-describedby"], hintId]
          .filter(Boolean)
          .join(" ")}
        onChange={(event) => {
          setPassword(event.target.value);
          onChange?.(event);
        }}
      />
      <PasswordStrengthHint id={hintId} password={password} />
    </>
  );
}
