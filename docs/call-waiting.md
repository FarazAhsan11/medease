# Waiting in a call and running late (CALL-06, DASH-02)

The doctor's overview shows who is waiting in a call right now, with a Join button on the row. The patient waiting in the call is told the doctor has been notified, and sees the doctor's one-tap "running late" message.

## Who is waiting: Presence, not a database flag

Each call page already tracks Realtime Presence on its private channel `call:<appointment id>`, under the key `patient` or `doctor` (`call-connection.ts`). Presence removes someone by itself when their tab closes or their network drops ([Presence](https://supabase.com/docs/guides/realtime/presence)). A "waiting" column in the database would need the patient's page to clear it on the way out, and a closed laptop never does, so the overview would show patients waiting who left long ago.

`useCallPresence` (`src/features/video-call/hooks/use-call-presence.ts`) joins `call:<id>` for each of today's visits whose call window is open, listens to presence `sync` and never calls `track()`. So the call pages never see the overview as a participant: `otherIsPresent()` only counts tracked keys. A patient present without the doctor is "Waiting"; both present is "In call".

- **Authorisation**: the existing `realtime.messages` select policy (`can_join_call`) already allows presence for the two participants inside the call window ([Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)). Nothing new is open.
- **Scale**: this is the one place a page opens channels beyond `user:<id>`. It's bounded: only calls whose window is open, so with 10-minute slots and a window of 5 minutes before to 15 after, a doctor watches 3 or 4 at most. Channels are added and dropped one by one as windows open and close, and joins wait for a channel that is still leaving.
- **Telling the doctor**: the overview raises a toast once per visit when a patient starts waiting, and the row keeps a badge. A doctor not on the overview gets a bell notice (below).

## What the database keeps

`20261221150000_call_waiting.sql`:

- `notify_patient_waiting(p_appointment_id)`: the patient (`private.patient_caller`) inside an open call. The first time, it stamps `appointments.patient_waiting_at` and sends the doctor a `patient_waiting` notice linking to `/doctor`; later calls return the first time and send nothing, so leaving and rejoining can't flood the doctor. The call screen says "has been notified" only after it succeeds.
- `send_running_late(p_appointment_id, p_minutes)`: the doctor (`private.doctor_caller`), a booked visit, from 30 minutes before the start until the call closes, minutes 5, 10, 15, 20 or 30 (also a table check). It keeps `running_late_minutes` and `running_late_at` on the visit, sends the patient a `doctor_running_late` notice at most once every 5 minutes, and broadcasts `running_late` on the patient's `user:<id>` channel with the visit id, minutes and time.
- Neither column can be written directly (`authenticated` has no update grant on `appointments`).
- Notices hold a kind and a link only. The bell wording is generic and no email is sent.

## The patient's call page

`ConsultationView` reads the latest running-late message with the visit. `useWaitingNotices` calls `notifyPatientWaiting` once the connection reaches "waiting", and applies `running_late` events from `subscribeToUserChannel`, reading again only after the channel reconnects. `WaitingNote` shows both in the lobby and on the call stage, as a `status` region so a screen reader announces changes.

## Rate limits

`rateLimits.callNoticeUser` (120 an hour) covers both actions.

## Not done here

- DASH-02's "this week's earnings" waits for consultation payments (PAY-01).
- The doctor doesn't see their own last running-late message after a reload, only the toast when it's sent.
