// Public: it only allows sending reports. Unset, error tracking is off and
// errors are only in the server logs. In its own file because every page loads
// it, and the rest of error tracking only after an error.
export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
