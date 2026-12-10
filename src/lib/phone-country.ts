import { phoneCountries, type PhoneCountry } from "@/lib/phone-countries";

export const DEFAULT_PHONE_COUNTRY = "PK";

const byCode = new Map(phoneCountries.map((country) => [country[0], country]));

export function findPhoneCountry(code: string): PhoneCountry {
  return byCode.get(code) ?? byCode.get(DEFAULT_PHONE_COUNTRY)!;
}

// Splits a stored number (+923001234567) into its country and the rest, so a
// form can show it in the picker. A calling code shared by several countries
// (+1, +7, +44) picks the main one.
export function splitPhone(value: string | null | undefined) {
  const phone = (value ?? "").trim();
  if (phone.startsWith("+")) {
    const digits = phone.replace(/\D/g, "");
    const match = phoneCountries
      .filter((country) => country[4] && digits.startsWith(country[2]))
      .sort((a, b) => b[2].length - a[2].length)[0];
    if (match) {
      return { country: match[0], number: digits.slice(match[2].length) };
    }
  }
  return { country: DEFAULT_PHONE_COUNTRY, number: phone };
}

// What the form sends: a number typed with + or 00 is taken as it is;
// otherwise the picked country's code goes in front, without the national
// prefix (the 0 in 0300 1234567). The server parses and checks it.
export function joinPhone(countryCode: string, number: string) {
  const typed = number.trim();
  if (!typed || /^(\+|00)/.test(typed)) return typed;
  const [, , dial, nationalPrefix] = findPhoneCountry(countryCode);
  const digits = typed.replace(/\D/g, "");
  const national =
    nationalPrefix && digits.startsWith(nationalPrefix)
      ? digits.slice(nationalPrefix.length)
      : digits;
  return `+${dial}${national}`;
}
