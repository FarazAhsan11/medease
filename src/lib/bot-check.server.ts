import "server-only";

import { checkBotId } from "botid/server";

import { formError } from "@/lib/form-state";

const CHECK_TIMEOUT_MS = 3000;

// Vercel BotID: a script that doesn't run our page's own JavaScript can't
// produce the signal the check reads. Only pages listed in
// `src/instrumentation-client.ts` send it, so an action used on any other
// page would refuse everyone.
//
// A check that fails or takes too long lets the request through. BotID is one
// layer, and the rate limits and the database's own checks stay behind it: a
// Vercel outage mustn't stop people logging in or writing to support.
async function isBotRequest() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { isBot } = await Promise.race([
      checkBotId({
        // Local servers have no Vercel token, so the check can't run there.
        developmentOptions: { bypass: "HUMAN" },
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("timed out")),
          CHECK_TIMEOUT_MS,
        );
      }),
    ]);
    // A search engine's crawler has no reason to send a form either.
    return isBot === true;
  } catch (error) {
    console.error(
      "Bot check failed:",
      error instanceof Error ? error.message : error,
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Call it after the form's own checks and before the rate limits, so a bot
// can't use up the attempts of the account or network it's aiming at. `form`
// only names the form in the log, to spot real people being refused.
export async function botCheckError(form: string) {
  if (!(await isBotRequest())) return null;

  console.warn(`Bot check refused: ${form}`);
  return formError(
    "We couldn't confirm this came from a person. Reload the page and try again.",
    "bot_check_failed",
  );
}
