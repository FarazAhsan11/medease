import "server-only";

import {
  SUPPORT_PAGE_SIZE,
  type SupportView,
} from "@/features/support-inbox/lib/support-inbox";
import { createClient } from "@/lib/supabase/server";

type TicketRow = {
  id: string;
  reference: string;
  source: string;
  name: string;
  subject: string;
  status: string;
  assigned_to: string | null;
  assignee_email: string | null;
  created_at: string;
  reply_count: number;
  total: number;
};

type ReplyRow = {
  id: string;
  author_email: string | null;
  body: string;
  emailed_at: string | null;
  created_at: string;
};

export type SupportCounts = Record<SupportView, number>;

export type SupportTicketSummary = {
  id: string;
  reference: string;
  source: string;
  name: string;
  subject: string;
  status: "open" | "closed";
  assignedTo: string | null;
  assigneeEmail: string | null;
  createdAt: string;
  replyCount: number;
};

export type SupportTicket = {
  id: string;
  reference: string;
  source: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: "open" | "closed";
  assignedTo: string | null;
  assigneeEmail: string | null;
  assignedAt: string | null;
  createdAt: string;
  closedAt: string | null;
};

export type SupportReply = {
  id: string;
  authorEmail: string | null;
  body: string;
  emailedAt: string | null;
  createdAt: string;
};

// Every function below refuses anyone but an admin who passed two-factor.
export async function getSupportCounts(): Promise<SupportCounts> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_support_counts");
  if (error) throw new Error(`admin_support_counts: ${error.message}`);

  const row = data[0];
  return {
    open: Number(row?.open_count ?? 0),
    mine: Number(row?.mine_count ?? 0),
    unassigned: Number(row?.unassigned_count ?? 0),
    closed: Number(row?.closed_count ?? 0),
  };
}

export async function listSupportTickets(view: SupportView, page: number) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_support_tickets", {
    p_view: view,
    p_limit: SUPPORT_PAGE_SIZE,
    p_offset: (page - 1) * SUPPORT_PAGE_SIZE,
  });
  if (error) throw new Error(`admin_support_tickets: ${error.message}`);

  const tickets: SupportTicketSummary[] = (data as TicketRow[]).map((row) => ({
    id: row.id,
    reference: row.reference,
    source: row.source,
    name: row.name,
    subject: row.subject,
    status: row.status as "open" | "closed",
    assignedTo: row.assigned_to,
    assigneeEmail: row.assignee_email,
    createdAt: row.created_at,
    replyCount: Number(row.reply_count),
  }));

  return { tickets, total: Number(data[0]?.total ?? 0) };
}

export async function getSupportTicket(
  id: string,
): Promise<SupportTicket | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_get_support_ticket", {
    p_id: id,
  });
  if (error) throw new Error(`admin_get_support_ticket: ${error.message}`);

  const row = data[0];
  if (!row) return null;

  return {
    id: row.id,
    reference: row.reference,
    source: row.source,
    name: row.name,
    email: row.email,
    subject: row.subject,
    message: row.message,
    status: row.status as "open" | "closed",
    assignedTo: row.assigned_to,
    assigneeEmail: row.assignee_email,
    assignedAt: row.assigned_at,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

export async function getSupportReplies(id: string): Promise<SupportReply[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_support_ticket_replies", {
    p_id: id,
  });
  if (error) throw new Error(`admin_support_ticket_replies: ${error.message}`);

  return (data as ReplyRow[]).map((row) => ({
    id: row.id,
    authorEmail: row.author_email,
    body: row.body,
    emailedAt: row.emailed_at,
    createdAt: row.created_at,
  }));
}
