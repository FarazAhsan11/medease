import { renderEmail } from "@/lib/render-email";

// To the sender. It says we have the message and quotes the reference; it
// never repeats what they wrote, since an inbox is not a private place.
export function contactReceivedEmail(name: string, reference: string) {
  return renderEmail({
    subject: "We received your message",
    preview: `Your reference is ${reference}.`,
    heading: "We received your message",
    paragraphs: [
      `Hi ${name},`,
      "Thanks for writing to MedEase. We usually reply within one working day, to this address.",
      `Your reference is ${reference}. Quote it if you write to us again about this.`,
    ],
    footnote:
      "If you didn't send this, you can ignore this email. For an emergency, don't wait for a reply: call Rescue 1122.",
  });
}

// To our own support mailbox. The subject carries only the reference, so the
// inbox preview names no one and says nothing about the request.
export function contactTeamEmail(ticket: {
  reference: string;
  name: string;
  email: string;
  subject: string;
  message: string;
}) {
  return renderEmail({
    subject: `New support message ${ticket.reference}`,
    preview: "A message from the contact form.",
    heading: "New contact form message",
    paragraphs: [
      `Reference: ${ticket.reference}`,
      `From: ${ticket.name} <${ticket.email}>`,
      `Subject: ${ticket.subject}`,
      ticket.message,
    ],
    footnote:
      "Reply to the address above. The message is also saved as a ticket.",
  });
}
