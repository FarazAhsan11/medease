# Passwords (FIX-18)

New passwords need 8 to 72 characters (Supabase's limit is 72) and must not appear in a known data breach. There are no rules about digits, capitals or symbols.

## Where it applies

Every place that sets a password calls `breachedPasswordError` (`src/features/auth/lib/breached-password.server.ts`) after validating the form:

- sign-up for patients, doctors and labs (`signUpBlocked`, after the sign-up IP rate limit, so the lookup can't be used in bulk; a refused password counts towards that limit);
- password reset and accepting a lab staff invitation, after the emailed token is checked (so a made-up token can't make us call the service), and a refused password puts the token back, so the link still works;
- changing the password in settings, after the current password is checked.

`npm run admin:create` and `npm run db:seed` aren't checked: only the operator runs them.

Every new-password field uses `NewPasswordInput`, which shows a live hint under the field (`getPasswordStrength`, `src/features/auth/lib/password-strength.ts`): too short, too few different characters, then fair, good and strong at 8, 12 and 15 characters. The hint is advice only; the server's rules are the length and the breach check.

## Choices

- **Our own check, not Supabase's setting.** Supabase's leaked-password protection is on the Pro plan only, and its docs describe it for sign-up and password changes. Our accounts are created and reset through the admin API (`createUser`, `updateUserById`), so we can't rely on it covering them. Turning it on later as well does no harm: `authFormError` already words its `pwned` error.
- **Have I Been Pwned's range API.** Only the first 5 characters of the password's SHA-1 leave the server (k-anonymity), with `Add-Padding: true` so the answer's size doesn't hint at the match, and the padding entries (count 0) are ignored. The API is free, needs no key and isn't rate limited. No personal data is sent, so it isn't in the privacy policy's provider table; the Security section mentions it.
- **Fail open.** If the lookup fails or takes over 3 seconds, the password is accepted, so an outage of the service doesn't stop sign-ups or resets.
- **8 characters, not 15.** NIST SP 800-63B-4 asks for 15 when a password is the only factor and 8 otherwise, and for a check against breached passwords instead of composition rules. Doctors, labs and admins always use two-factor; patients can turn it on. Decided 2026-12-14: patients keep the 8-character minimum, with or without two-factor.

## Sources

- Supabase, Password security: https://supabase.com/docs/guides/auth/password-security
- Have I Been Pwned API v3, Pwned Passwords: https://haveibeenpwned.com/API/v3#PwnedPasswords
- Padding: https://www.troyhunt.com/enhancing-pwned-passwords-privacy-with-padding/
- NIST SP 800-63B-4, passwords: https://pages.nist.gov/800-63-4/sp800-63b/passwords/
