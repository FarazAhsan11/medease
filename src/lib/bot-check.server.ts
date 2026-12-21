import "server-only";

import { checkBotId } from "botid/server";

// Vercel BotID: a script that doesn't run our page's own JavaScript can't
// produce the signal the check reads. Only forms listed in
// `src/instrumentation-client.ts` carry it.
//
// A failed check lets the request through. BotID is one layer, and the rate
// limit and the database's own checks stay behind it: a Vercel outage mustn't
// stop people writing to support.
export async function isBotRequest() {
  try {
    const { isBot } = await checkBotId({
      // Local servers have no Vercel token, so the check can't run there.
      developmentOptions: { bypass: "HUMAN" },
    });
    // A search engine's crawler has no reason to send a form either.
    return isBot;
  } catch (error) {
    console.error(
      "Bot check failed:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}
