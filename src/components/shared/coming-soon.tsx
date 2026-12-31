import type { LucideIcon } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { buttonVariants } from "@/components/ui/button";

// SUP-07. Stands in for a feature that isn't live, instead of a mock-up someone
// could take for the real thing, and points to what they can use today.
type ComingSoonProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  action: { label: string; href: string };
};

export function ComingSoon({
  icon,
  title,
  description,
  action,
}: ComingSoonProps) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={description}
      action={
        <Link
          href={action.href}
          className={buttonVariants({ className: "h-9 px-4" })}
        >
          {action.label}
        </Link>
      }
    />
  );
}
