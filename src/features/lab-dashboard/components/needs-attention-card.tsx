import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";

import { PanelCard } from "@/components/shared/panel-card";
import type { AttentionItem } from "@/features/lab-dashboard/lib/lab-overview";

type NeedsAttentionCardProps = {
  items: AttentionItem[];
};

// What to act on now, each linking to the list where it's done (LAB-09).
export function NeedsAttentionCard({ items }: NeedsAttentionCardProps) {
  return (
    <PanelCard title="Needs attention">
      {items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Nothing needs attention right now.
        </p>
      ) : (
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.label}>
              <Link
                href={item.href}
                className="flex items-center justify-between gap-3 px-5 py-3 text-sm transition-colors hover:bg-muted/50"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full bg-warning"
                    aria-hidden
                  />
                  {item.label}
                </span>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
