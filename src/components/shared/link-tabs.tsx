import Link from "next/link";

import { cn } from "@/lib/utils";

export type LinkTab = {
  label: string;
  href: string;
  current: boolean;
  // Shown beside the label when above zero.
  count?: number;
};

type LinkTabsProps = {
  label: string;
  tabs: LinkTab[];
};

// Tabs whose choice lives in the URL, so each one loads only its own list.
export function LinkTabs({ label, tabs }: LinkTabsProps) {
  return (
    <nav aria-label={label} className="flex gap-2 overflow-x-auto pb-1">
      {tabs.map((tab) => (
        <Link
          key={tab.label}
          href={tab.href}
          aria-current={tab.current ? "page" : undefined}
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors",
            tab.current
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
          )}
        >
          {tab.label}
          {tab.count !== undefined && tab.count > 0 && (
            <span
              className={cn(
                "rounded-full px-1.5 text-xs",
                tab.current
                  ? "bg-primary-foreground/20"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {tab.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
