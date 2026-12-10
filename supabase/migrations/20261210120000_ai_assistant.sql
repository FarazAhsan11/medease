-- AI health assistant (AI-01 to AI-05) -----------------------------------------
-- Conversations are not stored: they live in the patient's browser tab and go to
-- the model through the AI Gateway with zero data retention. The database only
-- keeps the patient's acceptance of the AI notice (AI-04), which the chat route
-- checks before every message. Daily and hourly message caps (AI-03) use the
-- shared rate limiter (hit_rate_limit), so no new table is needed.

alter table public.user_consents
  drop constraint if exists user_consents_document_check;

alter table public.user_consents
  add constraint user_consents_document_check check (
    document in (
      'terms',
      'privacy',
      'telemedicine-consent',
      'partner-terms',
      'ai-assistant-notice'
    )
  );

-- The assistant's suggestion and the directory's specialty filter both look up
-- approved doctors by specialty.
create index if not exists doctor_profiles_approved_specialization_idx
  on public.doctor_profiles (specialization)
  where verification_status = 'approved';
