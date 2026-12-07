import type { NoteHistoryEntry } from "@/features/appointments/lib/appointment-notes";
import { formatDateTime } from "@/lib/datetime";

type NoteHistoryListProps = {
  entries: NoteHistoryEntry[];
  timezone: string;
};

// Every saved version of the notes and every addendum, newest first. The
// newest version is the current note.
// Numbers each version in order, then lists newest first.
function labelEntries(entries: NoteHistoryEntry[]) {
  const versions = entries.filter((entry) => entry.kind === "version").length;
  let version = 0;
  return entries
    .map((entry) => {
      if (entry.kind === "addendum") return { entry, label: "Addendum" };
      version += 1;
      return {
        entry,
        label:
          version === versions
            ? `Version ${version} (current)`
            : `Version ${version}`,
      };
    })
    .toReversed();
}

export function NoteHistoryList({ entries, timezone }: NoteHistoryListProps) {
  return (
    <ol className="grid gap-3">
      {labelEntries(entries).map(({ entry, label }) => (
        <li key={entry.id} className="rounded-2xl border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">
            {label} · {formatDateTime(entry.createdAt, timezone)}
          </p>
          <p className="mt-2 text-sm break-words whitespace-pre-line">
            {entry.body || (
              <span className="text-muted-foreground">Cleared</span>
            )}
          </p>
        </li>
      ))}
    </ol>
  );
}
