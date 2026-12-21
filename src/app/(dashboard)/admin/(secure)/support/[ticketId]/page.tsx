import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { DetailList } from "@/components/shared/detail-list";
import { PanelCard } from "@/components/shared/panel-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { adminRoutes } from "@/config/routes";
import { AUDIT_TIMEZONE } from "@/features/admin/lib/audit-log";
import { assignSupportTicket } from "@/features/support-inbox/actions/assign-support-ticket";
import { closeSupportTicket } from "@/features/support-inbox/actions/close-support-ticket";
import { SupportReplyForm } from "@/features/support-inbox/components/support-reply-form";
import { SupportReplyList } from "@/features/support-inbox/components/support-reply-list";
import { SupportTicketButton } from "@/features/support-inbox/components/support-ticket-button";
import {
  getSupportReplies,
  getSupportTicket,
} from "@/features/support-inbox/data/support-inbox";
import { supportSourceLabels } from "@/features/support-inbox/lib/support-inbox";
import { requireAdmin } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/datetime";

export const metadata: Metadata = {
  title: "Support ticket",
};

export default async function AdminSupportTicketPage({
  params,
}: PageProps<"/admin/support/[ticketId]">) {
  const admin = await requireAdmin();
  const { ticketId } = await params;
  if (!z.uuid().safeParse(ticketId).success) notFound();

  const [ticket, replies] = await Promise.all([
    getSupportTicket(ticketId),
    getSupportReplies(ticketId),
  ]);
  if (!ticket) notFound();

  const open = ticket.status === "open";
  const mine = ticket.assignedTo === admin.id;
  const heldByColleague = ticket.assignedTo !== null && !mine;

  return (
    <>
      <BackLink href={adminRoutes.support}>Support inbox</BackLink>
      <DashboardPageHeader
        title={ticket.subject}
        description={`${ticket.reference} · received ${formatDateTime(ticket.createdAt, AUDIT_TIMEZONE)}`}
        actions={
          <>
            {open && ticket.assignedTo === null && (
              <SupportTicketButton
                action={assignSupportTicket}
                fields={{ ticketId: ticket.id, assign: "true" }}
                label="Take it"
                variant="default"
              />
            )}
            {open && ticket.assignedTo !== null && (
              <SupportTicketButton
                action={assignSupportTicket}
                fields={{ ticketId: ticket.id, assign: "false" }}
                label="Release"
              />
            )}
            {open && !heldByColleague && (
              <SupportTicketButton
                action={closeSupportTicket}
                fields={{ ticketId: ticket.id, close: "true" }}
                label="Close ticket"
              />
            )}
            {!open && (
              <SupportTicketButton
                action={closeSupportTicket}
                fields={{ ticketId: ticket.id, close: "false" }}
                label="Reopen"
              />
            )}
          </>
        }
      />

      <PanelCard
        title="Message"
        action={
          open ? (
            <StatusBadge tone={ticket.assignedTo === null ? "warning" : "info"}>
              {ticket.assignedTo === null
                ? "Unassigned"
                : mine
                  ? "Yours"
                  : (ticket.assigneeEmail ?? "A colleague")}
            </StatusBadge>
          ) : (
            <StatusBadge tone="muted">Closed</StatusBadge>
          )
        }
      >
        <div className="grid gap-4 px-5 py-4">
          <DetailList
            items={[
              { label: "From", value: ticket.name },
              { label: "Email", value: ticket.email },
              {
                label: "Source",
                value: supportSourceLabels[ticket.source] ?? ticket.source,
              },
            ]}
          />
          <p className="border-t pt-4 text-sm break-words whitespace-pre-wrap">
            {ticket.message}
          </p>
        </div>
      </PanelCard>

      <PanelCard title="Replies">
        <SupportReplyList ticketId={ticket.id} replies={replies} />
        {open && !heldByColleague && (
          <div className="border-t">
            <SupportReplyForm ticketId={ticket.id} />
          </div>
        )}
        {open && heldByColleague && (
          <p className="border-t px-5 py-4 text-sm text-muted-foreground">
            {ticket.assigneeEmail ?? "A colleague"} has this ticket. Release it
            to answer it yourself.
          </p>
        )}
      </PanelCard>
    </>
  );
}
