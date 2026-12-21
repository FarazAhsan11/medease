import { z } from "zod";

// The same limit as `admin_reply_support_ticket`, which checks it again.
export const supportReplySchema = z.object({
  ticketId: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1, "Write your reply.")
    .max(4000, "Use 4,000 characters or fewer."),
});

export const supportAssignSchema = z.object({
  ticketId: z.uuid(),
  assign: z.enum(["true", "false"]).transform((value) => value === "true"),
});

export const supportCloseSchema = z.object({
  ticketId: z.uuid(),
  close: z.enum(["true", "false"]).transform((value) => value === "true"),
});

export const supportResendSchema = z.object({
  ticketId: z.uuid(),
  replyId: z.uuid(),
});
