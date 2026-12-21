import { renderEmail } from "@/lib/render-email";

// To the person who wrote to us. The subject carries only the reference, and
// the body is what the admin wrote: it never repeats the original message.
export function supportReplyEmail(reference: string, body: string) {
  return renderEmail({
    subject: `Reply to your message ${reference}`,
    preview: `Our reply to your message ${reference}.`,
    heading: "We've replied to your message",
    paragraphs: [body],
    footnote: `Your reference is ${reference}. Reply to this email to continue, and for an emergency call Rescue 1122.`,
  });
}
