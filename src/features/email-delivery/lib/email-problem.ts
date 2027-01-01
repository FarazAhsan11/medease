// What the email provider reported about an address (NTF-04).
export type EmailProblem = "bounced" | "complained";

export const emailProblemText: Record<
  EmailProblem,
  { title: string; description: (email: string) => string }
> = {
  bounced: {
    title: "Our emails aren't reaching you",
    description: (email) =>
      `An email to ${email} was returned, so we've stopped sending reminders and updates there. They still appear here in the app. If the mailbox works again, turn emails back on.`,
  },
  complained: {
    title: "You're only getting account emails",
    description: (email) =>
      `An email we sent to ${email} was marked as spam, so we've stopped sending reminders and updates there. They still appear here in the app.`,
  },
};
