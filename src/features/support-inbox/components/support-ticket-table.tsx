import Link from "next/link";

import { StatusBadge } from "@/components/shared/status-badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { adminRoutes } from "@/config/routes";
import { AUDIT_TIMEZONE } from "@/features/admin/lib/audit-log";
import type { SupportTicketSummary } from "@/features/support-inbox/data/support-inbox";
import { formatDateTime } from "@/lib/datetime";

type SupportTicketTableProps = {
  tickets: SupportTicketSummary[];
  adminId: string;
};

export function SupportTicketTable({
  tickets,
  adminId,
}: SupportTicketTableProps) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Message</TableHead>
            <TableHead className="hidden sm:table-cell">Received</TableHead>
            <TableHead className="hidden md:table-cell">Held by</TableHead>
            <TableHead className="hidden sm:table-cell">Replies</TableHead>
            <TableHead className="pr-5 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tickets.map((ticket) => (
            <TableRow key={ticket.id}>
              <TableCell className="max-w-64 pl-5 whitespace-normal">
                <p className="font-medium break-words">{ticket.subject}</p>
                <p className="text-xs text-muted-foreground">
                  {ticket.name} · {ticket.reference}
                </p>
              </TableCell>
              <TableCell className="hidden text-muted-foreground sm:table-cell">
                {formatDateTime(ticket.createdAt, AUDIT_TIMEZONE)}
              </TableCell>
              <TableCell className="hidden md:table-cell">
                {ticket.status === "closed" ? (
                  <StatusBadge tone="muted">Closed</StatusBadge>
                ) : ticket.assignedTo === null ? (
                  <StatusBadge tone="warning">Unassigned</StatusBadge>
                ) : ticket.assignedTo === adminId ? (
                  <StatusBadge tone="info">You</StatusBadge>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {ticket.assigneeEmail ?? "A colleague"}
                  </span>
                )}
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                {ticket.replyCount}
              </TableCell>
              <TableCell className="pr-5 text-right">
                <Link
                  href={adminRoutes.supportTicket(ticket.id)}
                  className={buttonVariants({
                    variant: "outline",
                    size: "sm",
                    className: "h-8 px-3",
                  })}
                >
                  Open
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
