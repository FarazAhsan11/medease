import { StatusBadge } from "@/components/shared/status-badge";
import { AUDIT_TIMEZONE } from "@/features/admin/lib/audit-log";
import { resendSupportReply } from "@/features/support-inbox/actions/resend-support-reply";
import type { SupportReply } from "@/features/support-inbox/data/support-inbox";
import { formatDateTime } from "@/lib/datetime";

import { SupportTicketButton } from "./support-ticket-button";

export function SupportReplyList({
  ticketId,
  replies,
}: {
  ticketId: string;
  replies: SupportReply[];
}) {
  if (replies.length === 0) {
    return (
      <p className="px-5 py-4 text-sm text-muted-foreground">No reply yet.</p>
    );
  }

  return (
    <ul className="divide-y">
      {replies.map((reply) => (
        <li key={reply.id} className="grid gap-2 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {reply.authorEmail ?? "Removed admin"} ·{" "}
              {formatDateTime(reply.createdAt, AUDIT_TIMEZONE)}
            </p>
            {reply.emailedAt ? (
              <StatusBadge tone="success">Emailed</StatusBadge>
            ) : (
              <div className="flex items-center gap-2">
                <StatusBadge tone="warning">Not sent</StatusBadge>
                <SupportTicketButton
                  action={resendSupportReply}
                  fields={{ ticketId, replyId: reply.id }}
                  label="Send again"
                />
              </div>
            )}
          </div>
          <p className="text-sm break-words whitespace-pre-wrap">
            {reply.body}
          </p>
        </li>
      ))}
    </ul>
  );
}
