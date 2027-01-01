// The free plan allows 5,000 reports a month, so an outage that repeats one
// error on every request mustn't use them up or crowd out other errors.
const MINUTE = 60_000;
const REPEAT_WINDOW = 10 * MINUTE;
const MAX_REPEATS = 3;

/** Says whether an error may be sent, counting it if so. */
export function createBudget(maxPerMinute: number) {
  const repeats = new Map<string, number>();
  let repeatsSince = 0;
  let minuteSince = 0;
  let sent = 0;

  return (error: string) => {
    const now = Date.now();
    if (now - repeatsSince >= REPEAT_WINDOW) {
      repeatsSince = now;
      repeats.clear();
    }
    if (now - minuteSince >= MINUTE) {
      minuteSince = now;
      sent = 0;
    }

    const seen = repeats.get(error) ?? 0;
    if (seen >= MAX_REPEATS || sent >= maxPerMinute) return false;

    repeats.set(error, seen + 1);
    sent++;
    return true;
  };
}
