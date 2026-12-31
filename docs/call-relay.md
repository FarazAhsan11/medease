# Call relay (CALL-03)

Calls run browser to browser. Some networks (many offices, some mobile carriers) block that, and the call then needs a TURN relay to pass the encrypted video on.

## How it works

1. The person presses Join, Rejoin or Try again. The browser asks `/api/calls/<appointment id>/ice-servers` (`getCallIceServers` in `src/features/video-call/data/`).
2. The server checks `can_join_call`, the same rule as the signaling channel: this visit's patient or doctor, past two-factor, booked, inside the call window. Then the limit `rateLimits.callRelayUser` (60 an hour).
3. It asks Cloudflare for a username and password that expire a minute after the call window closes, and returns them. Nothing about the visit or the person is sent.
4. The browser tries a direct connection and the relay together, and uses the relay only if direct fails.

The key (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`) stays on the server. Credentials are never in the page's HTML, and someone who isn't in the call, or is too early or late, gets only the public STUN server.

## Choices

- **Cloudflare Realtime TURN.** No server to run, close to users worldwide, ports 443 and 80 for strict networks, 1,000 GB free a month and then $0.05 per GB. It can't read the media (WebRTC encrypts it end to end). Running coturn ourselves means a server to patch and one location.
- **Lifetime ends with the call window**, so nothing needs refreshing during a call, and copied credentials are worthless soon after. A person whose booking is cancelled during the call keeps working credentials until then, but is already off the signaling channel's rule for joining again.
- **Fetched on Join, not with the page.** A lobby can sit open for a long time, and the page may load before the window opens.
- **A failed request doesn't stop the call.** After 3 seconds without an answer from Cloudflare (6 in the browser, for a stalled connection), or on any error, the call goes on with STUN only, and Try again asks for new credentials.
- **A route, not a Server Action.** Server Actions run one at a time, so a stalled request would also hold up the one Try again sends, and the browser can't cancel it.
- **Required in production.** `next.config.ts` fails a production build on Vercel without the key, so the version already online stays up. Previews and local servers run without it.
- **Cloudflare's STUN instead of Google's**, so calls involve one provider.

## Set up

1. Cloudflare dashboard, Realtime, TURN Server, Create. Keep the key ID and the secret (starts with `k1`, shown once).
2. Vercel project `medease-5elw`, Settings, Environment Variables: add `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (Sensitive) for Production, and Preview if calls are tested there. Deploy.
3. Test a call with one side on mobile data. In Chrome, `chrome://webrtc-internals` shows the selected candidate pair; `relay` means the relay is in use.

To replace a key, create a new one, change both variables, redeploy, and delete the old key a few hours later.

## In the logs

- `Call relay is off`: the key is missing.
- `Call relay credentials refused: 401` or `403`: wrong or deleted key.
- `Call relay credentials failed: TimeoutError`: Cloudflare was slow; that call went direct only.

## Sources

- Credentials and lifetime: https://developers.cloudflare.com/realtime/turn/generate-credentials/
- Price, free tier and what Cloudflare can see: https://developers.cloudflare.com/realtime/turn/faq/
