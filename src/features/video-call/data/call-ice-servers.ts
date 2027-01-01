import "server-only";

import { z } from "zod";

import { getCallWindow } from "@/features/appointments/lib/appointments";
import {
  STUN_ONLY,
  type IceServer,
} from "@/features/video-call/lib/ice-servers";
import { createTurnCredentials } from "@/features/video-call/lib/turn-credentials.server";
import { errorText } from "@/lib/error-text";
import { isRateLimited, rateLimits } from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// CALL-03. Asked for when someone joins or retries a call. Relay credentials
// go only to this visit's patient and doctor while its call is open
// (can_join_call, the same rule as the signaling channel); anyone else gets
// the public STUN server. Runs in the background of a live call, so it never
// redirects.
export async function getCallIceServers(
  appointmentId: string,
): Promise<IceServer[]> {
  const parsed = z.uuid().safeParse(appointmentId);
  if (!parsed.success) return STUN_ONLY;

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.sub;
  if (!userId) return STUN_ONLY;

  const [access, visit] = await Promise.all([
    supabase.rpc("can_join_call", { p_topic: `call:${parsed.data}` }),
    supabase
      .from("appointments")
      .select("starts_at, ends_at")
      .eq("id", parsed.data)
      .maybeSingle(),
  ]);
  const error = access.error ?? visit.error;
  if (error) {
    console.error("Call relay check failed:", error.code, errorText(error));
    return STUN_ONLY;
  }
  if (access.data !== true || !visit.data) return STUN_ONLY;
  if (await isRateLimited(rateLimits.callRelayUser, userId)) return STUN_ONLY;

  const { closesAt } = getCallWindow(visit.data.starts_at, visit.data.ends_at);
  return (await createTurnCredentials(closesAt)) ?? STUN_ONLY;
}
