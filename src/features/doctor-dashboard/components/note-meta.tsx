import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { doctorRoutes } from "@/config/routes";
import {
  hasNoteHistory,
  type AppointmentNote,
} from "@/features/appointments/lib/appointment-notes";
import { formatDateTime } from "@/lib/datetime";

type NoteMetaProps = {
  appointmentId: string;
  note: AppointmentNote | null;
  timezone: string;
};

// "Edited · saved Tue, Dec 3 · 10:02 AM · History": when the note was last
// saved, and a link to every earlier version and addendum.
export function NoteMeta({ appointmentId, note, timezone }: NoteMetaProps) {
  const parts: ReactNode[] = [];
  if (note && note.versionCount > 1) parts.push("Edited");
  if (note?.text) {
    parts.push(`Saved ${formatDateTime(note.updatedAt, timezone)}`);
  }
  if (hasNoteHistory(note)) {
    parts.push(
      <Link
        href={doctorRoutes.notesHistory(appointmentId)}
        className="text-primary hover:underline"
      >
        History
      </Link>,
    );
  }
  if (parts.length === 0) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden>·</span>}
          <span>{part}</span>
        </Fragment>
      ))}
    </p>
  );
}
