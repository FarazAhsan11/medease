import {
  CalendarClockIcon,
  ChevronRightIcon,
  CreditCardIcon,
  FileTextIcon,
  FlaskConicalIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { IconTile } from "@/components/shared/icon-tile";
import { StatusBadge } from "@/components/shared/status-badge";
import type { Person } from "@/features/family/lib/people";
import {
  describeTodo,
  type PatientTodo,
  type PatientTodoKind,
} from "@/features/patient-dashboard/lib/todos";

const icons: Record<PatientTodoKind, LucideIcon> = {
  book_tests: FlaskConicalIcon,
  follow_up: CalendarClockIcon,
  report_ready: FileTextIcon,
  payment_due: CreditCardIcon,
  profile: UserRoundIcon,
};

type TodoItemProps = {
  todo: PatientTodo;
  // Who it's for, when that's a family member.
  person: Person | null;
  today: string;
};

export function TodoItem({ todo, person, today }: TodoItemProps) {
  const { title, detail, href, file } = describeTodo(todo, today);
  const content = (
    <>
      <IconTile
        icon={icons[todo.kind]}
        size="sm"
        tone={
          todo.urgent
            ? "warning"
            : todo.kind === "report_ready"
              ? "success"
              : "brand"
        }
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
        {person && (
          <StatusBadge tone="muted" className="mt-1.5">
            {`For ${person.name}`}
          </StatusBadge>
        )}
      </span>
      <ChevronRightIcon
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
    </>
  );
  const className =
    "flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-secondary/40";

  return (
    <li>
      {file ? (
        // A plain link: the route redirects to the file.
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={className}
        >
          {content}
        </a>
      ) : (
        <Link href={href} className={className}>
          {content}
        </Link>
      )}
    </li>
  );
}
