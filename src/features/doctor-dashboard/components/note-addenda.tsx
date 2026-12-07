import type { NoteAddendum } from "@/features/appointments/lib/appointment-notes";
import { formatDateTime } from "@/lib/datetime";

type NoteAddendaProps = {
  addenda: NoteAddendum[];
  timezone: string;
};

// Addenda written after the notes locked, oldest first. They can't be changed.
export function NoteAddenda({ addenda, timezone }: NoteAddendaProps) {
  if (addenda.length === 0) return null;

  return (
    <ul className="grid gap-2">
      {addenda.map((addendum) => (
        <li key={addendum.id} className="rounded-xl border p-3 text-sm">
          <p className="text-xs font-medium text-muted-foreground">
            Addendum · {formatDateTime(addendum.createdAt, timezone)}
          </p>
          <p className="mt-1 break-words whitespace-pre-line">
            {addendum.body}
          </p>
        </li>
      ))}
    </ul>
  );
}
