"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";

import {
  getCallWindow,
  type Appointment,
} from "@/features/appointments/lib/appointments";
import { useNow } from "@/hooks/use-now";
import { createClient } from "@/lib/supabase/client";

export type CallPresence = "waiting" | "in-call";

type Watched = Pick<Appointment, "id" | "status" | "startsAt" | "endsAt">;

// Leaving takes a round trip, and until it's done the client hands back the
// same closing channel for the topic, so watching it again waits for it.
const leaving = new Map<string, Promise<unknown>>();

function leave(channel: RealtimeChannel) {
  const removal = createClient()
    .removeChannel(channel)
    .catch(() => undefined)
    .finally(() => {
      if (leaving.get(channel.topic) === removal) leaving.delete(channel.topic);
    });
  leaving.set(channel.topic, removal);
}

const without = (current: Record<string, CallPresence>, id: string) => {
  if (!(id in current)) return current;
  const next = { ...current };
  delete next[id];
  return next;
};

// DASH-02 and CALL-06, the doctor's side: who is in which call right now.
// Each call page tracks Realtime Presence on "call:<id>" under its role, and
// Presence drops someone by itself when their tab closes or their network
// goes, so this can't show a patient waiting who already left. The overview
// listens without tracking, so neither side's call sees it as a participant.
// Only calls whose window is open are watched (a few at a time), and Realtime
// refuses any other join through can_join_call.
export function useCallPresence(appointments: Watched[]) {
  const now = useNow();
  const [presence, setPresence] = useState<Record<string, CallPresence>>({});
  const channels = useRef(new Map<string, RealtimeChannel>());

  const openIds =
    now === 0
      ? []
      : appointments
          .filter((item) => {
            if (item.status !== "booked") return false;
            const { opensAt, closesAt } = getCallWindow(
              item.startsAt,
              item.endsAt,
            );
            return now >= opensAt && now < closesAt;
          })
          .map((item) => item.id);
  // Changes only when a window opens or closes, not every second.
  const key = openIds.join();

  useEffect(() => {
    const wanted = new Set(key ? key.split(",") : []);
    const open = channels.current;

    for (const [id, channel] of open) {
      if (wanted.has(id)) continue;
      open.delete(id);
      leave(channel);
      setPresence((current) => without(current, id));
    }

    const toJoin = [...wanted].filter((id) => !open.has(id));
    if (toJoin.length === 0) return;

    let stopped = false;
    const supabase = createClient();
    void (async () => {
      // Private channels are authorised with the user's token.
      await Promise.all([
        supabase.realtime.setAuth(),
        ...toJoin.map((id) => leaving.get(`realtime:call:${id}`)),
      ]);
      if (stopped) return;
      for (const id of toJoin) {
        if (open.has(id)) continue;
        const channel = supabase.channel(`call:${id}`, {
          config: { private: true },
        });
        channel
          .on("presence", { event: "sync" }, () => {
            const keys = Object.keys(channel.presenceState());
            const patient = keys.includes("patient");
            const doctor = keys.includes("doctor");
            setPresence((current) =>
              patient
                ? { ...current, [id]: doctor ? "in-call" : "waiting" }
                : without(current, id),
            );
          })
          .subscribe();
        open.set(id, channel);
      }
    })();

    return () => {
      stopped = true;
    };
  }, [key]);

  // Leave every call channel with the page.
  useEffect(() => {
    const open = channels.current;
    return () => {
      for (const channel of open.values()) leave(channel);
      open.clear();
    };
  }, []);

  return { presence, openIds: new Set(openIds) };
}
