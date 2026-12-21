import { initBotId } from "botid/client/core";

// Forms that bots find worth filling in. Each needs the same check on the
// server (`isBotRequest`). A Server Action posts to the page it's used on.
initBotId({
  protect: [{ path: "/contact", method: "POST" }],
});
