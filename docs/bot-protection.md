# Bot protection (AUTH-07)

Public forms that create accounts, test passwords or send email are checked by Vercel BotID before anything else happens. There is no puzzle: the page's own script signs the request, and a script that skips the page can't.

## Where it applies

`botCheckError` (`src/lib/bot-check.server.ts`) runs in each action after the form's own checks and before the rate limits:

| Form                                                                | Pages                      |
| ------------------------------------------------------------------- | -------------------------- |
| Sign-in (all roles)                                                 | `/login`, `/login/*`       |
| Sign-up (patient, doctor, lab) and resending the confirmation email | `/register`, `/register/*` |
| Asking for a password reset                                         | `/forgot-password`         |
| Contact                                                             | `/contact`                 |

It runs before the limits so that a bot can't use up the sign-in attempts of the account it's aiming at, or of a mobile network shared by many people.

**The two lists must match.** The browser signs only posts to the pages in `src/instrumentation-client.ts`, and a Server Action posts to the page it's used on. An action that calls `botCheckError` from a page that isn't listed refuses every real person in production, and nothing shows it locally, where the check always answers "human".

Not checked: setting a new password from the emailed link and accepting a lab invitation (the one-time token is the check, and the page sits behind an email), two-factor codes (after sign-in, with their own limits), and anything signed in.

## Choices

- **BotID Basic, not a CAPTCHA.** It's free on every Vercel plan, needs no new provider or key, and asks nothing of the person, so sign-in keeps to WCAG 2.2's 3.3.8 (no puzzle to log in). Deep Analysis is paid, on Pro; it can be turned on later without code changes.
- **One layer of several.** Basic stops scripts that never open the page, not a driven real browser. The limits per account and per network, the breached-password check and two-factor stay behind it.
- **Fail open.** If Vercel's check fails or takes over 3 seconds, the request goes on to the limits, and `Bot check failed` is logged. A login that depends on another service being up would lock patients out of their records.
- **A failed script can be retried.** BotID loads its script on the first submit and never loads it again while the tag is on the page, so one dropped connection would leave every later submit waiting forever. `src/instrumentation-client.ts` removes a tag that failed: the person sees the usual connection message and the next try works.

## In production

- The project needs OIDC on (Vercel, Settings, Security, on by default). Without it every check fails open and logs `Bot check failed`.
- `Bot check refused: <form>` in the logs is a refusal; no address or email is logged. A run of these alongside support messages means real people are being refused. A Vercel Firewall bypass rule for the path turns the check off without a deployment.
- `curl` can't test it: a request made outside the page is refused by design.

## Sources

- BotID: https://vercel.com/docs/botid, https://vercel.com/docs/botid/get-started
- Native form posts and Server Actions: https://vercel.com/docs/botid/form-submissions
- Bypass rules and hosts: https://vercel.com/docs/botid/advanced-configuration
- OWASP, Credential Stuffing Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html
- WCAG 2.2, 3.3.8: https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
