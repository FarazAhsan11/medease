import "server-only";

import { createHash } from "node:crypto";

import type { FormState } from "@/lib/form-state";

// Have I Been Pwned's range API (k-anonymity): only the first 5 characters of
// the password's SHA-1 leave the server, and padded answers hide how many
// matches came back. https://haveibeenpwned.com/API/v3#PwnedPasswords
const RANGE_URL = "https://api.pwnedpasswords.com/range/";
const TIMEOUT_MS = 3000;

export const BREACHED_PASSWORD_MESSAGE =
  "This password has appeared in a data breach. Please choose a different one.";

// True when the password is in a known breach. A slow or failed lookup lets
// the password through: sign-up and resets shouldn't stop when the service is
// down, and the length rule still applies.
export async function isBreachedPassword(password: string) {
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  try {
    const response = await fetch(`${RANGE_URL}${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "MedEase" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      console.warn("Pwned Passwords lookup failed:", response.status);
      return false;
    }

    const body = await response.text();
    for (const line of body.split("\n")) {
      const [lineSuffix, count] = line.trim().split(":");
      // Padding lines have a count of 0.
      if (lineSuffix === suffix) return Number(count) > 0;
    }
    return false;
  } catch (error) {
    console.warn(
      "Pwned Passwords lookup failed:",
      error instanceof Error ? error.name : "unknown",
    );
    return false;
  }
}

// The form error for a breached password, or null when it's fine to use.
export async function breachedPasswordError(
  password: string,
): Promise<FormState | null> {
  if (!(await isBreachedPassword(password))) return null;

  return {
    status: "error",
    code: "breached_password",
    message: BREACHED_PASSWORD_MESSAGE,
    fieldErrors: { password: [BREACHED_PASSWORD_MESSAGE] },
  };
}
