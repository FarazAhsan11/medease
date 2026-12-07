import "server-only";

import type {
  AppointmentNote,
  NoteHistoryEntry,
} from "@/features/appointments/lib/appointment-notes";
import { createClient } from "@/lib/supabase/server";

// About 37 characters per uuid in the query string keeps a batch near 4 KB.
const IDS_PER_REQUEST = 100;

type NoteRow = {
  appointment_id: string;
  notes: string;
  updated_at: string;
  version_count: number;
};

type EntryRow = {
  id: string;
  appointment_id: string;
  kind: "version" | "addendum";
  body: string;
  created_at: string;
};

function batch(ids: string[]) {
  const batches = [];
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
    batches.push(ids.slice(i, i + IDS_PER_REQUEST));
  }
  return batches;
}

// The doctor's private notes on these appointments, with their addenda, keyed
// by appointment id. Row level security returns only the caller's own. Ids go
// in the URL, so long lists are read in batches at once; earlier versions stay
// on the history page.
export async function getAppointmentNotes(
  appointmentIds: string[],
): Promise<Record<string, AppointmentNote>> {
  if (appointmentIds.length === 0) return {};

  const supabase = await createClient();
  const batches = batch(appointmentIds);
  const [noteResults, addendumResults] = await Promise.all([
    Promise.all(
      batches.map((ids) =>
        supabase
          .from("appointment_notes")
          .select("appointment_id, notes, updated_at, version_count")
          .in("appointment_id", ids)
          .returns<NoteRow[]>(),
      ),
    ),
    Promise.all(
      batches.map((ids) =>
        supabase
          .from("appointment_note_entries")
          .select("id, appointment_id, kind, body, created_at")
          .eq("kind", "addendum")
          .in("appointment_id", ids)
          .order("created_at")
          .returns<EntryRow[]>(),
      ),
    ),
  ]);

  const notes: Record<string, AppointmentNote> = {};
  for (const { data, error } of noteResults) {
    if (error) throw new Error(`appointment_notes: ${error.message}`);
    for (const row of data) {
      notes[row.appointment_id] = {
        text: row.notes,
        updatedAt: row.updated_at,
        versionCount: row.version_count,
        addenda: [],
      };
    }
  }
  for (const { data, error } of addendumResults) {
    if (error) throw new Error(`appointment_note_entries: ${error.message}`);
    for (const row of data) {
      // Addenda only exist on a locked note, which always has a row, but an
      // empty note still shows them.
      notes[row.appointment_id] ??= {
        text: "",
        updatedAt: row.created_at,
        versionCount: 1,
        addenda: [],
      };
      notes[row.appointment_id].addenda.push({
        id: row.id,
        body: row.body,
        createdAt: row.created_at,
      });
    }
  }
  return notes;
}

// Every saved version and addendum of one appointment's notes, oldest first.
export async function getNoteHistory(
  appointmentId: string,
): Promise<NoteHistoryEntry[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointment_note_entries")
    .select("id, appointment_id, kind, body, created_at")
    .eq("appointment_id", appointmentId)
    .order("created_at")
    .order("id")
    .returns<EntryRow[]>();

  if (error) throw new Error(`appointment_note_entries: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    kind: row.kind,
    body: row.body,
    createdAt: row.created_at,
  }));
}
