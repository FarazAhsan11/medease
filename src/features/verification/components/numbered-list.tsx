import type { ReactNode } from "react";

// A counted, numbered list on the check page: medicines or tests.
export function NumberedList({
  title,
  items,
}: {
  title: string;
  items: ReactNode[];
}) {
  return (
    <section className="grid gap-2">
      <h2 className="text-sm font-semibold">
        {title}{" "}
        <span className="font-normal text-muted-foreground">
          ({items.length})
        </span>
      </h2>
      <ol className="grid gap-1.5 text-sm">
        {items.map((item, index) => (
          <li key={index} className="flex gap-2">
            <span className="w-5 shrink-0 text-muted-foreground">
              {index + 1}.
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
