export const SUPPORT_PAGE_SIZE = 25;

export const supportViews = ["open", "mine", "unassigned", "closed"] as const;
export type SupportView = (typeof supportViews)[number];

export const supportViewLabels: Record<SupportView, string> = {
  open: "Open",
  mine: "Mine",
  unassigned: "Unassigned",
  closed: "Closed",
};

export const supportSourceLabels: Record<string, string> = {
  contact: "Contact form",
};

export type SupportSearch = { view: SupportView; page: number };

export function parseSupportSearch(
  params: Record<string, string | string[] | undefined>,
): SupportSearch {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const view = first(params.view);
  const page = Number.parseInt(first(params.page) ?? "", 10);

  return {
    view: supportViews.find((known) => known === view) ?? "open",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

export const EMAIL_SUPPRESSED_MESSAGE =
  "This address has been bouncing our emails. Check it with the person another way, or try again tomorrow.";

// What the replying admin sees when the database refuses.
export const supportErrorMessages: Record<string, string> = {
  not_admin: "Only an admin who has passed two-factor can do that.",
  ticket_not_found: "That ticket no longer exists.",
  ticket_closed: "This ticket is closed. Reopen it first.",
  assigned_to_other:
    "A colleague has this ticket. Ask them to release it, or release it yourself first.",
  invalid_reply: "Write a reply of up to 4,000 characters.",
  reply_not_found: "That reply no longer exists.",
};
