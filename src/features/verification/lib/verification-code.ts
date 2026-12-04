// Verification codes on prescriptions (RX-03) and medical certificates
// (RX-05): 12 characters of Crockford base32, shown as XXXX-XXXX-XXXX. Safe to
// import from client components.

const CODE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

// What someone typed or scanned, as stored: dashes and spaces dropped, and the
// letters people mistake for digits read as those digits. Null if it can't be
// a code. Keep in step with private.normalize_verification_code.
export function normalizeVerificationCode(input: string): string | null {
  const code = input
    .replace(/[\s-]/g, "")
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  return CODE.test(code) ? code : null;
}

export function formatVerificationCode(code: string) {
  return code.replace(/(.{4})(?=.)/g, "$1-");
}

export const verifyRoutes = {
  home: "/verify",
  code: (code: string) => `/verify/${formatVerificationCode(code)}`,
} as const;
