"use client";

import { useEffect, useRef, useState } from "react";

import { subscribeToUserChannel } from "@/features/messaging/lib/user-channel";
import { notifyPatientWaiting } from "@/features/video-call/actions/notify-patient-waiting";
import { readRunningLate } from "@/features/video-call/actions/read-running-late";
import type { RunningLate } from "@/features/video-call/lib/running-late";

const WAIT_BEFORE_NOTIFY_MS = 5_000;

type UseWaitingNoticesOptions = {
  // Off for the doctor's side of the call.
  enabled: boolean;
  appointmentId: string;
  userId: string;
  // True while the patient is in the call and the doctor isn't.
  waiting: boolean;
  initialRunningLate: RunningLate | null;
};

// CALL-06, the patient's side: tell the doctor once when the patient starts
// waiting, and keep the doctor's "running late" message current from the
// patient's own live channel.
export function useWaitingNotices({
  enabled,
  appointmentId,
  userId,
  waiting,
  initialRunningLate,
}: UseWaitingNoticesOptions) {
  const [notified, setNotified] = useState(false);
  const [runningLate, setRunningLate] = useState(initialRunningLate);
  const asked = useRef(false);

  // The connection says "waiting" the moment it joins, before Presence shows
  // a doctor who is already there, so only a wait that lasts counts.
  useEffect(() => {
    if (!enabled || !waiting || asked.current) return;
    const timer = setTimeout(() => {
      asked.current = true;
      void notifyPatientWaiting(appointmentId).then(setNotified);
    }, WAIT_BEFORE_NOTIFY_MS);
    return () => clearTimeout(timer);
  }, [enabled, waiting, appointmentId]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeToUserChannel(userId, {
        onRunningLate: (change) => {
          if (change.appointment_id !== appointmentId) return;
          setRunningLate({ minutes: change.minutes, sentAt: change.sent_at });
        },
        onLive: (when) => {
          if (when !== "reconnect") return;
          void readRunningLate(appointmentId).then(
            (latest) => latest && setRunningLate(latest),
          );
        },
    });
  }, [enabled, userId, appointmentId]);

  return { notified, runningLate };
}
