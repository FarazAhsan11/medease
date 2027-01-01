import { initBotId } from "botid/client/core";

import { watchClientErrors } from "@/lib/error-tracking/report-client-error";

// First, so it also sees errors from the rest of this file (OBS-01).
watchClientErrors();

// Pages with a form that bots find worth filling in. Each action needs the
// same check on the server (`botCheckError`). A Server Action posts to the page
// it's used on, so these are page paths, and they must cover every page that
// shows the form. Design: `docs/bot-protection.md`.
initBotId({
  protect: [
    "/contact",
    "/login",
    "/login/*",
    "/register",
    "/register/*",
    "/forgot-password",
  ].map((path) => ({ path, method: "POST" })),
});

// BotID loads its script on the first submit and doesn't load it again while
// the tag is on the page, so after one failed load every later submit would
// wait forever. Without the tag, trying again loads it again.
const BOT_ID_PATH = "/149e9513-01fa-4fb0-aad4-566afd725d1b/";

window.addEventListener(
  "error",
  ({ target }) => {
    if (target instanceof HTMLScriptElement && target.src.includes(BOT_ID_PATH))
      target.remove();
  },
  // Load errors don't bubble.
  true,
);
