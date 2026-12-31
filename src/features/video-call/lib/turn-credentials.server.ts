import "server-only";

import { z } from "zod";

import type { IceServer } from "@/features/video-call/lib/ice-servers";
import { getTurnEnv } from "@/lib/env.server";

const REQUEST_TIMEOUT_MS = 3000;
// What Cloudflare accepts, in seconds.
const MIN_TTL = 60;
const MAX_TTL = 48 * 60 * 60;
// The browser signs relay requests until the call's last second.
const TTL_MARGIN = 60;

const responseSchema = z.object({
  iceServers: z
    .array(
      z.object({
        urls: z.union([z.string(), z.array(z.string()).min(1)]),
        username: z.string().optional(),
        credential: z.string().optional(),
      }),
    )
    .refine((servers) => servers.some((s) => s.username && s.credential), {
      message: "No relay in the response",
    }),
});

// CALL-03. A username and password for Cloudflare's relay that stop working
// when the call window closes. The long-lived key never leaves the server.
// Null when there's no relay to give: the call then tries a direct connection.
// docs/call-relay.md.
export async function createTurnCredentials(
  closesAt: number,
): Promise<IceServer[] | null> {
  const turn = getTurnEnv();
  if (!turn) {
    if (process.env.NODE_ENV === "production") {
      console.error("Call relay is off: TURN_KEY_ID or its token is missing.");
    }
    return null;
  }

  const secondsLeft = Math.ceil((closesAt - Date.now()) / 1000) + TTL_MARGIN;
  const ttl = Math.min(MAX_TTL, Math.max(MIN_TTL, secondsLeft));

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turn.TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${turn.TURN_KEY_API_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      console.error("Call relay credentials refused:", response.status);
      return null;
    }

    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) {
      console.error("Call relay credentials: unexpected response.");
      return null;
    }
    return parsed.data.iceServers;
  } catch (error) {
    console.error(
      "Call relay credentials failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    return null;
  }
}
