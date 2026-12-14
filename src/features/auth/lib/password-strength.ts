// A hint while someone types a new password. Length is what matters most
// (NIST SP 800-63B-4), so there are no rules about digits or symbols; the
// server also refuses passwords found in data breaches.
export type PasswordStrength = {
  level: 0 | 1 | 2 | 3;
  label: string;
};

export const PASSWORD_HINT =
  "At least 8 characters. A few unrelated words make a strong password.";

export function getPasswordStrength(password: string): PasswordStrength | null {
  if (!password) return null;

  if (password.length < 8) {
    return { level: 0, label: "Too short: use at least 8 characters." };
  }
  if (new Set(password.toLowerCase()).size < 5) {
    return { level: 0, label: "Too easy to guess: mix in more characters." };
  }
  if (password.length < 12) {
    return { level: 1, label: "Fair. A longer password is stronger." };
  }
  if (password.length < 15) return { level: 2, label: "Good." };

  return { level: 3, label: "Strong." };
}
