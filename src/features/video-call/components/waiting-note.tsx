import { BellRingIcon, ClockAlertIcon } from "lucide-react";

import type { RunningLate } from "@/features/video-call/lib/running-late";
import { formatTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";

type WaitingNoteProps = {
  doctorName: string;
  notified: boolean;
  runningLate: RunningLate | null;
  timezone: string;
  // On the dark call stage, or on a card.
  tone: "dark" | "light";
};

// CALL-06: what the patient knows while waiting for the doctor. Read out when
// it changes, so someone waiting with the screen off still hears it.
export function WaitingNote({
  doctorName,
  notified,
  runningLate,
  timezone,
  tone,
}: WaitingNoteProps) {
  const text = tone === "dark" ? "text-white" : "text-foreground";

  return (
    <div role="status" className="grid gap-2 text-sm">
      {runningLate && (
        <p
          className={cn(
            "flex items-start gap-2 rounded-xl px-3 py-2 text-left",
            tone === "dark" ? "bg-white/10" : "bg-warning-soft",
            text,
          )}
        >
          <ClockAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {doctorName} is running about {runningLate.minutes} minutes late
            (sent {formatTime(runningLate.sentAt, timezone)}).
          </span>
        </p>
      )}
      {notified && (
        <p className={cn("flex items-center justify-center gap-2", text)}>
          <BellRingIcon className="size-4 shrink-0" aria-hidden />
          {doctorName} has been notified that you&apos;re here.
        </p>
      )}
    </div>
  );
}
