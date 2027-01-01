# Error tracking (OBS-01)

Errors in production go to Sentry, which groups them and emails us about new ones. Nothing in a report may say whose data was involved.

## What is reported

- **Server, thrown**: pages, route handlers, Server Actions and the proxy, through `onRequestError` in `src/instrumentation.ts`. Tags: the route, Vercel's request id, and `digest`, the "Error reference" a person sees on the error page. Search Sentry for `digest:<reference>`.
- **Server, handled**: everything logged with `console.error`. Use it for failures we catch, with fixed words and an error code; `console.warn` stays in the logs only.
- **Browser**: uncaught errors, unhandled rejections, `error.tsx` and `global-error.tsx`. An error with a digest came from the server and isn't sent twice. Dropped connections, browser extensions and known noise are ignored.

Code: `src/lib/error-tracking/`. Without `NEXT_PUBLIC_SENTRY_DSN` all of it is off and the SDK isn't loaded.

## No health data

`scrubEvent` (`scrub.ts`) builds a new report from a short list of fields, so anything else the SDK collects, now or after an update, is left out. It never sends the user, IP address, cookies, headers other than the browser's name, request bodies, query strings, breadcrumbs, variables or lines of code.

- **Addresses** keep only route words: `/patient/lab-reports/[id]`.
- **Messages** lose quoted values, emails, phone numbers, CNICs, dates, ids, tokens and Postgres row values.
- A name written into a message without quotes can't be recognised. So an error message or `console.error` never includes someone's data, the rule we already have for logs.

`npm run test:errors` checks this, and runs in CI.

No tracing, session replay or log shipping: they record what a person does and sees.

## Choices

- **Sentry, EU region.** A maintained Next.js SDK, source maps with Turbopack, and a free plan (5,000 errors a month, one user) that can store data in Frankfurt. The region can't be changed later. Self-hosting means a server to run.
- **Browser reports go through `/api/error-reports`**, so Sentry never gets the person's IP address and the content security policy stays closed. The route accepts only our own project's address, 100 KB at most, 120 an hour per network address.
- **The browser SDK loads after the first error.** Most visitors never download it. The cost: an error is lost if the connection drops before it loads.
- **Limits**: the same error 3 times in 10 minutes, and 10 reports a minute, for each page and each server, so an outage can't use up the month. Sentry's count is therefore not how often an error happened.
- **Source maps** are uploaded during the build and deleted from it, so they are never public. A failed upload warns and the deploy goes on.
- **Optional, unlike the call relay**: a missing key doesn't block a deploy, because patients notice nothing.

## Set up

1. Create a Sentry account at https://sentry.io/signup/ and choose **European Union** as the data storage location. Create a project: platform Next.js, alert on every new issue.
2. In the project's Settings, Security & Privacy: turn on "Prevent Storing of IP Addresses" and keep data scrubbing on.
3. In the organization's Settings, Auth Tokens (organization tokens): create a token for source maps.
4. Vercel project `medease-5elw`, Settings, Environment Variables, Production:

   | Variable                 | Value                                   |
   | ------------------------ | --------------------------------------- |
   | `NEXT_PUBLIC_SENTRY_DSN` | Project settings, Client Keys (DSN)     |
   | `SENTRY_ORG`             | The organization's slug                 |
   | `SENTRY_PROJECT`         | The project's slug                      |
   | `SENTRY_AUTH_TOKEN`      | The token from step 3, marked Sensitive |

5. Redeploy. The build must not say `Source map upload:` or `Error reports will show minified code`.
6. Check it: on the live site, open the browser console and run `setTimeout(() => { throw new Error("Error tracking test") })`. The issue appears in Sentry and an email arrives.
7. The first real error should show our file names and lines, not minified code. Then OBS-01 is Built.

## Sources

- Setup and source maps: https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/
- What the SDK collects by default (version 11 collects much more than 10): https://docs.sentry.io/platforms/javascript/guides/nextjs/migration/v10-to-v11/
- EU storage: https://docs.sentry.io/organization/data-storage-location/
- Plans: https://sentry.io/pricing/
