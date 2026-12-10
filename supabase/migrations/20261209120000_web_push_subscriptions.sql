-- Web push (Pass 63): the installed web app (PWA) gets the same phone alerts
-- the native builds did.
--
-- A browser's push registration is stored in the SAME public.push_tokens
-- table the phones use, so the existing RLS (a worker manages only their own
-- rows), the notify_push trigger and the push-notification Edge Function all
-- apply unchanged:
--   token     = the subscription's endpoint URL (unique per browser install)
--   platform  = 'web'
--   p256dh    = the browser's public encryption key  (new, base64url)
--   auth      = the browser's auth secret            (new, base64url)
-- The function sends Expo rows through Expo and 'web' rows as standard Web
-- Push (VAPID). Additive only: shipped clients never send these columns.
--
-- SETUP (besides the Pass 41 push setup): VAPID keys as function secrets —
-- see the BRANDON TO DO — Pass 63 block in docs/Dev-Tracker.md.

alter table public.push_tokens
  add column if not exists p256dh text,
  add column if not exists auth text;

comment on column public.push_tokens.token is
  'ExponentPushToken[...] for phones; the Web Push endpoint URL for platform = ''web''.';
comment on column public.push_tokens.p256dh is
  'Web Push only: the browser subscription''s P-256 public key (base64url).';
comment on column public.push_tokens.auth is
  'Web Push only: the browser subscription''s auth secret (base64url).';
