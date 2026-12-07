import { LockIcon } from "lucide-react";

import {
  areNotesLocked,
  notesLockAt,
  type AppointmentNote,
} from "@/features/appointments/lib/appointment-notes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { AppointmentNotesForm } from "@/features/doctor-dashboard/components/appointment-notes-form";
import { NoteAddenda } from "@/features/doctor-dashboard/components/note-addenda";
import { NoteAddendumForm } from "@/features/doctor-dashboard/components/note-addendum-form";
import { NoteMeta } from "@/features/doctor-dashboard/components/note-meta";
import { formatDate } from "@/lib/datetime";

type AppointmentNotesProps = {
  appointment: Appointment;
  note: AppointmentNote | null;
};

// The doctor's private notes on a visit (FIX-14): editable until 14 days after
// the start, every save kept as a version; then read only, with addenda.
export function AppointmentNotes({ appointment, note }: AppointmentNotesProps) {
  const { id, timezone } = appointment;
  const locked = areNotesLocked(appointment);

  return (
    <div className="grid gap-3">
      {locked ? (
        <div className="grid gap-1.5">
          <p className="text-sm font-medium">Consultation notes</p>
          <p className="rounded-xl bg-muted p-3 text-sm break-words whitespace-pre-line">
            {note?.text || "No notes were written."}
          </p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <LockIcon className="size-3" aria-hidden />
            Only you can see these notes. They locked 14 days after the visit;
            add an addendum for anything new.
          </p>
        </div>
      ) : (
        <AppointmentNotesForm
          appointmentId={id}
          notes={note?.text ?? ""}
          hint={`Only you can see these notes. Every save is kept; you can edit them until ${formatDate(new Date(notesLockAt(appointment)), timezone)}.`}
        />
      )}
      <NoteMeta appointmentId={id} note={note} timezone={timezone} />
      <NoteAddenda addenda={note?.addenda ?? []} timezone={timezone} />
      {locked && <NoteAddendumForm appointmentId={id} />}
    </div>
  );
}
