import Link from "next/link";

import type { Person } from "@/features/family/lib/people";
import { cn } from "@/lib/utils";

type PersonFilterProps = {
  people: Person[];
  active: Person | null;
  // The page, and its other filters to keep.
  href: (personId: string | null) => string;
};

// Shows one person's records at a time (PRO-03). Links rather than buttons:
// the page filters on the server. Nothing shows for an account without
// family members.
export function PersonFilter({ people, active, href }: PersonFilterProps) {
  if (people.length < 2) return null;
  const options = [
    { id: null, label: "Everyone" },
    ...people.map((person) => ({
      id: person.id,
      label: person.relation === "self" ? "You" : person.name,
    })),
  ];

  return (
    <nav aria-label="Whose records" className="flex gap-2 overflow-x-auto pb-1">
      {options.map(({ id, label }) => {
        const current = id === (active?.id ?? null);
        return (
          <Link
            key={id ?? "everyone"}
            href={href(id)}
            scroll={false}
            aria-current={current ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-full border px-3.5 py-1.5 text-sm transition-colors",
              current
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
