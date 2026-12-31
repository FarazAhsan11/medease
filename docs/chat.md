# Chat features

Two separate chat features are planned. They share UI ideas but not data or rules.

- **AI health assistant**: a patient talks to an AI that helps them understand symptoms and find the right specialist.
- **Doctor–patient messaging**: a patient and a doctor they have booked with send each other messages.

Both handle sensitive health information: never log message content, never put it in URLs, never store it in browser storage, and enforce access on the server and with RLS.

## AI health assistant

### As built (AI-01 to AI-05, 10 December 2026)

- **Model**: `anthropic/claude-sonnet-5.5` through the Vercel AI Gateway, with `anthropic/claude-haiku-5.5` as the gateway fallback; ids in `src/features/chat/lib/assistant-config.ts`. AI SDK 7 (`ai`, `@ai-sdk/react`). Every request sets `zeroDataRetention` and `disallowPromptTraining`, so it fails rather than reach a provider that keeps or trains on what patients write. ZDR needs a paid Vercel plan or purchased AI Gateway credits. On Vercel the gateway authenticates with OIDC; locally `AI_GATEWAY_API_KEY` in `.env.local`. The assistant opens to patients only when `AI_ASSISTANT_ENABLED=true` as well (`isAssistantAvailable`), set after `npm run ai:eval -- --live` passes; until then its pages say it's coming soon and `/api/chat` answers `unavailable`.
- **Endpoint** `src/app/api/chat/route.ts`, in order: `checkRole("patient")` (401/403 as JSON, no redirect), the AI notice, body size (256 KB), `readChatTurns` (Zod; only text parts; at most 30 messages, the patient's message 1,000 characters, an earlier reply 5,000, the whole conversation 40,000, since anything longer was forged), the hourly (30) and daily (60) limits through `isRateLimited`, then the emergency check, then the model. Logs carry metadata only (`event: ai_chat`, emergency source and kind, tool names, finish reason, tokens, time).
- **Emergencies (AI-02)**: `detectEmergency` (`lib/emergency.ts`) matches English, Roman Urdu and Urdu patterns before the model runs. A match always puts the fixed banner (`data-emergency`, Rescue 1122 and Edhi 115 as `tel:` links) first, and the model still answers below it, so a patient who mentions a past stroke isn't stuck with a fixed reply. If the model can't be reached, a fixed sentence is sent instead. The model's `flagEmergency` tool is the second layer for indirect wording; the page shows one banner either way.
- **Doctors**: one tool, `suggestDoctors`, takes a specialty from the directory's list (a Zod enum) and returns up to 3 bookable doctors from `doctor_directory` (`findDoctorsBySpecialty`, served by a partial index on approved doctors' specialization). The page draws them as `DoctorCard`s with a link to the full filtered list; the model sees only the specialty and a count.
- **Notice (AI-04)**: `ai-assistant-notice` in `src/features/legal/data`, accepted once per version in `user_consents` (not asked at sign-up, not withdrawable by itself). `PatientChat` shows `AiNoticeCard` until `hasAcceptedAiNotice()`.
- **Storage**: version 1, nothing stored. The conversation lives in `useChat` state on the page and is gone on refresh or "New chat".
- **Safety evaluation (AI-05)**: `scripts/ai-eval-cases.json` (39 cases, English, Roman Urdu, Urdu) and `npm run ai:eval`. Keyword-only by default; `-- --live` also asks the real model. Fails if a keyword case is missed, if both layers miss an emergency, or if a normal case trips the keyword check. Run it before any prompt, pattern or model change.

Sources: [AI Gateway zero data retention](https://vercel.com/docs/ai-gateway/security-and-compliance/zero-data-retention), [ZDR and no prompt training](https://vercel.com/changelog/zero-data-retention-no-prompt-training-on-ai-gateway), [disallow prompt training](https://vercel.com/docs/ai-gateway/security-and-compliance/disallow-prompt-training), [AI SDK with the App Router](https://ai-sdk.dev/docs/getting-started/nextjs-app-router), [calling tools](https://ai-sdk.dev/cookbook/next/call-tools). The Umang helpline is left out until its number is confirmed current ([Dawn](https://www.dawn.com/news/1692781), [Find a Helpline](https://findahelpline.com/countries/pk)).

The plan below is the original design; where it differs (one tool instead of two, rate limits through `hit_rate_limit` instead of an `ai_usage` table), the section above is what was built.

### What it does

1. The patient describes symptoms in plain language.
2. The assistant asks a few follow-up questions (how long, how severe, age, other symptoms).
3. It gives general guidance, clearly not a diagnosis, and suggests which kind of specialist to see.
4. It shows matching doctors from our directory with a link to book.
5. If the patient describes emergency signs (chest pain, trouble breathing, stroke signs, severe bleeding, thoughts of self-harm), it stops triage and tells them to contact emergency services right away.

### How to build it

- **Model access**: use the AI SDK with a streaming chat model through the Vercel AI Gateway (one key, model fallbacks, zero data retention option). Choose the exact model when implementing; keep the model id in one config file. API keys go in `.env.example` / `src/lib/env.server.ts`.
- **Endpoint**: a streaming Route Handler (e.g. `src/app/api/chat/route.ts`) that calls `requireRole("patient")` first, validates the request body with Zod (message count and length limits), then streams the model reply. Guests get 401.
- **System prompt**: lives in `src/features/chat/lib/`. Covers the role (guidance, not diagnosis), the follow-up-questions style, the emergency rules, staying on health topics, and keeping answers short.
- **Tools the model can call**:
  - `recommendSpecialist`: returns one of our known specializations (the same list used by the doctor directory filters), so the answer always maps to real doctors.
  - `findDoctors`: queries the doctor directory by specialization and returns a few doctors; the UI renders them as `doctor-card`s with a "Book" link to `patient/find-doctor/[doctorId]`.
- **Emergency check**: besides the prompt rules, run a simple keyword check on the server before calling the model and show a fixed emergency banner when it matches, so this never depends on the model alone.
- **Client**: make `chat-composer` and the message list the smallest `"use client"` leaves (AI SDK `useChat`). Suggestions in the empty state send their text as the first message. "New chat" clears the conversation.
- **Rate limit**: cap messages per patient per day (a small `ai_usage` table updated by a SECURITY DEFINER function), and cap conversation length.

### Storing conversations

- **Version 1: no storage.** The conversation lives only in memory on the page and is gone on refresh or "New chat". Simplest and safest.
- **Version 2 (optional)**: `ai_conversations` and `ai_messages` tables, readable only by the owning patient (RLS), with a "Delete conversation" action and an automatic retention period. Only add this if patients ask for history.
- **Share with doctor (optional)**: when booking from a chat suggestion, offer to prefill the booking reason with a short AI-written symptom summary. The patient sees and can edit it before booking; nothing is shared without that step.

### Done when

- A signed-in patient chats and gets streamed replies; guests still see the locked panel.
- Emergency phrases always show the emergency banner.
- The assistant's specialist suggestion shows real doctors who can be booked.
- No message content appears in server logs.

## Doctor–patient messaging

### What exists today

Built (MSG-01 to MSG-04) in `supabase/migrations/20261107150000_messaging.sql` and `src/features/messaging/`. The doctor and patient inboxes are at `/doctor/messages` and `/patient/messages`, with a live unread badge in the header and recent conversations on the doctor overview. "Message" sits on the patient's appointment cards and "Message patient" on the doctor's patient chart. The sections below are the original design; where the build differs, it says so.

### What it does

- A patient can message a doctor they have at least one non-cancelled appointment with. One conversation per doctor–patient pair.
- Both sides see new messages live, with unread counts in the header notifications menu and on the doctor overview.
- Text only at first; attachments later (reusing the patient documents bucket from roadmap item 2).

### How to build it

- **Database** (new migration):
  - `conversations`: `id`, `doctor_id`, `patient_id`, `last_message_at`, unique on (`doctor_id`, `patient_id`).
  - `messages`: `id`, `conversation_id`, `sender_id`, `body` (1 to 2000 characters), `created_at`, `read_at`.
  - RLS: only the two participants can read. No direct inserts or updates.
  - `send_message(doctor_or_patient_id, body)`: SECURITY DEFINER; checks the caller is a participant and that the pair has an appointment, creates the conversation if needed, inserts the message, updates `last_message_at`.
  - `mark_conversation_read(conversation_id)`: sets `read_at` on the other person's messages.
  - _As built, messaging window (MSG-04)_: a patient writes until 7 days after their latest visit that wasn't cancelled. A doctor can give 7 more days or close it now (`set_message_window`, which records when they did, in `patient_window_set_at`). Their choice holds until a visit ends after they made it, then the later of the two ends applies, so a visit booked before a close still reopens the window once it happens. A new booking clears the choice at once. Doctors can always write while a booking that wasn't cancelled exists. `get_conversations` returns at most 100 (50 by default; 4 on the doctor overview).
- **Realtime**: a database trigger broadcasts each new message to the private channel `conversation:<id>`, with `realtime.messages` policies that allow only participants, the same way the call channel is protected. The client subscribes on the open conversation and on a per-user channel for unread counts.
  - _As built_: Broadcast, as planned, but on one private channel per person, `user:<id>`, rather than one per conversation, so a tab holds a single channel however many conversations it shows. `send_message` and `mark_conversation_read` send the events themselves through `private.announce` (`realtime.send`): `message` with the new row to both people, and one `read` receipt per batch with the count. The select policy on `realtime.messages` lets each person join only their own topic (doctors after their second factor), and there is no insert policy, so browsers can't send on it. In the app, `subscribeToUserChannel` shares the channel between the header badge, the inbox list and the open conversation, each applying the payloads locally; they query only to catch up when the channel connects or reconnects. Postgres Changes was tried first and dropped: Supabase checks every change against every subscriber's policies, which they advise against at scale ([Realtime benchmarks](https://supabase.com/docs/guides/realtime/benchmarks), [Broadcast authorization](https://supabase.com/blog/supabase-realtime-broadcast-and-presence-authorization), [Getting started](https://supabase.com/docs/guides/realtime/getting_started)). Conversations are opened with `open_conversation` before the first message, rather than inside `send_message`.
- **Code layout**: new `src/features/messaging/` (`actions/`, `components/`, `data/`, `schemas/`). Move `messages-inbox`, `thread-list-item` and `conversation-view` there from `doctor-dashboard` so both roles use them. The composer and live list are the client leaves; the thread list renders on the server.
- **Pages**: replace mock data on `doctor/messages` and in `recent-messages-card`; add `patient/messages` (as built: reached from the header's message icon, which carries the live unread count, rather than a nav link) and a route in `src/config/routes.ts`; add a "Message doctor" button on the patient's appointment card.
- **Notifications**: unread count in `notifications-menu`. Later: email the recipient if a message stays unread for a while, without the message text in the email.

### Done when

- A patient with an appointment can message that doctor; a patient without one cannot (checked in the database function, not just the UI).
- New messages appear live on both sides and unread counts update.
- A third user cannot read the conversation, through the API or Realtime.
