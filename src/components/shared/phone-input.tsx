"use client";

import { useState, type ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { phoneCountries } from "@/lib/phone-countries";
import { joinPhone, splitPhone } from "@/lib/phone-country";

type PhoneInputProps = Omit<
  ComponentProps<"input">,
  "name" | "type" | "value" | "defaultValue" | "onChange"
> & {
  name: string;
  defaultValue?: string | null;
};

// A phone field with a country picker (FIX-17). The visible input holds the
// number as people type it; a hidden input sends it with the country code.
export function PhoneInput({
  id,
  name,
  defaultValue,
  placeholder = "300 1234567",
  required,
  disabled,
  ...props
}: PhoneInputProps) {
  const [initial] = useState(() => splitPhone(defaultValue));
  const [country, setCountry] = useState(initial.country);
  const [number, setNumber] = useState(initial.number);

  return (
    <div className="flex gap-2">
      <NativeSelect
        aria-label="Country code"
        value={country}
        onChange={(event) => setCountry(event.target.value)}
        disabled={disabled}
        className="w-28 shrink-0"
      >
        {phoneCountries.map(([code, label, dial]) => (
          <NativeSelectOption key={code} value={code}>
            {`+${dial} ${label}`}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        value={number}
        onChange={(event) => setNumber(event.target.value)}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        {...props}
      />
      <input type="hidden" name={name} value={joinPhone(country, number)} />
    </div>
  );
}
