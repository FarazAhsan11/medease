# Things only you can do

Accounts, keys, payments and decisions. Development work is in [roadmap.md](./roadmap.md). Tick a box when it's done.

Never write a secret in this file: it's in git. Secrets go straight into Vercel.

Vercel variables: project `medease-5elw`, Settings, Environment Variables, Production. A new value only takes effect after a redeploy.

## Now: deploys are blocked

Every production deploy fails until this is done. The version already online stays up. Details: [call-relay.md](./call-relay.md).

- [ ] In the Cloudflare dashboard, go to Realtime, then TURN Server, and create a key. The secret is shown only once.
- [ ] Add both variables on Vercel:

  | Variable             | Value                                |
  | -------------------- | ------------------------------------ |
  | `TURN_KEY_ID`        | The key's ID                         |
  | `TURN_KEY_API_TOKEN` | The key's secret, starting with `k1` |

- [ ] Redeploy the latest commit on `main` from Vercel's Deployments page.
- [ ] Make one test call with a phone on mobile data. If it connects, CALL-03 can be marked Built.

## Soon

- [ ] Add `SUPPORT_EMAIL` on Vercel: the inbox that gets a copy of each contact form message. Without it, messages are only in the admin support inbox.
- [ ] Check the latest `ci.yml` run is green on the repository's Actions tab on GitHub (QA-01).

## Before launch

- [ ] Email (NTF-04): Gmail stays for now. Before launch, get a domain you own and an email provider; Amazon SES is recommended. You'll add the DNS records it gives you. Steps: [email-delivery.md](./email-delivery.md).
- [ ] Error tracking (OBS-01): create a free Sentry account with data stored in the European Union (it can't be changed later), add four variables on Vercel and send one test error. Steps: [error-tracking.md](./error-tracking.md).
- [ ] Database (REL-01, REL-02): move Supabase to a paid plan with point-in-time recovery, and create a second project for staging.
- [ ] Legal review (CMPL-03): have a lawyer review the five documents at `/legal`. They'll need the company's registered name and country. Points to raise are in [roadmap.md](./roadmap.md).
- [ ] Malware scanning (SEC-06): choose a scanner for uploaded files. Record sharing (REC-03, PRO-08) waits for this.

## To turn on finished features

- [ ] Online payments (PAY-07): open a merchant account with a payment provider. The provider's adapter is built after that. Checklist: [payments.md](./payments.md).
- [ ] AI assistant (AI-01 to AI-05): get an AI Gateway key on a Vercel account with zero data retention, and add it as `AI_GATEWAY_API_KEY`. Set `AI_ASSISTANT_ENABLED=true` only after `npm run ai:eval -- --live` passes.
