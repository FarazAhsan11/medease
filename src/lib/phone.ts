import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";

// Phone numbers are stored in E.164 (+923001234567) so they work for calls,
// SMS and WhatsApp (FIX-17). People type them however they like; numbers
// without a country code are read as Pakistani. The database checks the same
// shape (`*_phone_numbers.sql`).
const DEFAULT_COUNTRY = "PK";

export const PHONE_PLACEHOLDER = "0300 1234567";

export const phoneSchema = z
  .string()
  .trim()
  .min(1, "Enter a phone number.")
  .max(30, "That phone number is too long.")
  .transform((value, context) => {
    const parsed = parsePhoneNumberFromString(value, DEFAULT_COUNTRY);
    if (!parsed?.isValid()) {
      context.addIssue({
        code: "custom",
        message:
          "Enter a valid phone number. Add the country code if it isn't Pakistani.",
      });
      return z.NEVER;
    }
    return parsed.number;
  });

// An optional phone field: blank is saved as no number.
export const optionalPhoneSchema = z
  .string()
  .trim()
  .transform((value) => value || null)
  .pipe(phoneSchema.nullable());

// Shows a stored number the way people read it: +92 300 1234567.
export function formatPhone(phone: string) {
  return parsePhoneNumberFromString(phone)?.formatInternational() ?? phone;
}

// Whether a search finds this number however it's typed: "0300 123",
// "+92 300 123" and "300123" all match +923001234567.
export function phoneMatches(phone: string, query: string) {
  const digits = query.replace(/\D/g, "").replace(/^(00|0)/, "");
  return digits.length >= 3 && phone.replace(/\D/g, "").includes(digits);
}
