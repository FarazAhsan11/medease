# Email delivery (NTF-04)

Status: Partial. The app stops emailing addresses that bounce or report spam, but nothing reports them yet, because email still goes through Gmail (decided 2027-01-01). Before launch: our own domain and a provider that reports both.

## How sending works

Every email goes through `sendMail` or `sendMailAfterResponse` (`src/lib/mailer.server.ts`), over SMTP with the `SMTP_*` and `EMAIL_FROM` variables. Each one has a `kind`, and the database function `claim_email_send` is asked before it goes out:

| Kind      | Which emails                                                                                                                    | After a bounce | After a spam report |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------- |
| `account` | Confirm address, reset password, account deletion, support replies                                                              | One a day      | Sent                |
| `update`  | Bookings, cancellations, reminders, prescriptions, verification news, lab invitations, the contact form's receipt to its sender | Stopped        | Stopped             |

A third kind, `internal`, is for our own support inbox and skips the list: that inbox has no account, so nothing could take it off.

- Account emails keep going so nobody is locked out by a full mailbox or one press of "spam".
- Lab invitations are updates because the person didn't ask for one. The staff list shows a stopped one as expired, with Send again.
- An account email that fails to leave gives its daily try back (`release_email_send`).
- If the check itself fails, the email is sent: one more bounce does less harm than a lost password reset.
- A stopped reminder isn't a failure, so the cron routes count it as `suppressed` and still answer 200.

## The list

`email_suppressions` holds a SHA-256 of each address, never the address. `email_events` holds each provider event's id, so a repeat counts once. Both are closed to the API and written only through functions in `20270101120000_email_delivery.sql`.

An address comes off the list when:

- someone opens a link we emailed to it (`mark_email_working`). This clears a bounce, not a spam report;
- its owner presses "Turn emails back on" in the banner shown on every signed-in page (`resume_my_emails`, once a day);
- the account is deleted (`purge_account`).

Events from before the address was cleared are ignored. Events and cleared rows are deleted after 90 days.

## Left to do: the provider

Gmail sends no bounce or spam events, so the list stays empty until this is done.

Recommended: Amazon SES in Mumbai. Compared on 2027-01-01, from the providers' own pages:

| Provider   | Health data agreement (BAA) | Data kept in        | Price                                                 |
| ---------- | --------------------------- | ------------------- | ----------------------------------------------------- |
| Amazon SES | Yes                         | The region we pick  | $0.16 per 1,000                                       |
| Resend     | No                          | United States       | Free to 3,000 a month and 100 a day, then $20 a month |
| Mailgun    | Yes, plan not confirmed     | United States or EU | Free to 100 a day, then $15 a month                   |
| Postmark   | No                          | Not found           | Free to 100 a month, then $15 a month                 |

1. Owner: a domain, an AWS account, SES production access (first reply within 96 hours), and the SPF, DKIM and DMARC records.
2. Code: a webhook that calls `record_email_event` for permanent bounces and complaints only. SNS signs its messages: use signature version 2, accept the certificate only from an AWS host, and confirm the subscription.
3. Change `SMTP_*` and `EMAIL_FROM` on Vercel. SES works over SMTP, so the mailer stays. Use our list instead of SES's own suppression list, or the daily account email won't go out.
4. Privacy Policy: replace Google in the provider table, describe the list, and correct "booking confirmation emails always go out". Raise its version.

Sources: [SES pricing](https://aws.amazon.com/ses/pricing/), [SES HIPAA eligibility](https://aws.amazon.com/about-aws/whats-new/2019/07/amazon-ses-achieves-hipaa-eligibility/), [SES regions](https://docs.aws.amazon.com/general/latest/gr/ses.html), [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), [SNS signatures](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html), [Resend GDPR](https://resend.com/security/gdpr), [Resend regions](https://resend.com/docs/dashboard/domains/regions), [Resend pricing](https://resend.com/pricing), [Postmark HIPAA](https://postmarkapp.com/support/article/1041-is-postmark-hipaa-compliant), [Postmark pricing](https://postmarkapp.com/pricing), [Mailgun HIPAA](https://www.mailgun.com/glossary/hipaa/).
