import { InboxIcon } from "lucide-react";
import type { Metadata } from "next";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkTabs } from "@/components/shared/link-tabs";
import { PaginationLinks } from "@/components/shared/pagination-links";
import { adminRoutes } from "@/config/routes";
import {
  getSupportCounts,
  listSupportTickets,
} from "@/features/support-inbox/data/support-inbox";
import { SupportTicketTable } from "@/features/support-inbox/components/support-ticket-table";
import {
  SUPPORT_PAGE_SIZE,
  parseSupportSearch,
  supportViewLabels,
  supportViews,
} from "@/features/support-inbox/lib/support-inbox";
import { requireAdmin } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Support inbox",
};

export default async function AdminSupportPage({
  searchParams,
}: PageProps<"/admin/support">) {
  const admin = await requireAdmin();
  const { view, page } = parseSupportSearch(await searchParams);
  const [counts, { tickets, total }] = await Promise.all([
    getSupportCounts(),
    listSupportTickets(view, page),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / SUPPORT_PAGE_SIZE));

  return (
    <>
      <DashboardPageHeader
        title="Support inbox"
        description={`${counts.open} open, ${counts.unassigned} not yet taken`}
      />
      <LinkTabs
        label="Tickets"
        tabs={supportViews.map((tab) => ({
          label: supportViewLabels[tab],
          href:
            tab === "open"
              ? adminRoutes.support
              : `${adminRoutes.support}?view=${tab}`,
          current: tab === view,
          // The closed pile only grows, so it shows no count.
          count: tab === "closed" ? undefined : counts[tab],
        }))}
      />
      {tickets.length > 0 ? (
        <SupportTicketTable tickets={tickets} adminId={admin.id} />
      ) : (
        <EmptyState
          icon={InboxIcon}
          title="Nothing here"
          description={
            view === "closed"
              ? "No closed tickets yet."
              : "No tickets are waiting. Messages from the contact form appear here."
          }
        />
      )}
      <PaginationLinks
        basePath={adminRoutes.support}
        params={{ view: view === "open" ? "" : view }}
        page={page}
        totalPages={totalPages}
      />
    </>
  );
}
