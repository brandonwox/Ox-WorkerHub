// push-notification — sends one in-app notification to the recipient's
// devices: phones (Expo push) and installed web apps / browsers (Web Push).
//
// POST: called by the database trigger private.notify_push (over pg_net) for
// the pushed notification types, with the notifications row as the body; NOT
// by the app. Authenticated by the x-webhook-secret header (must equal the
// PUSH_WEBHOOK_SECRET secret) — a DB-originated call carries no user JWT, so
// verify_jwt is off for this function (config.toml). Runs with the service
// role to read public.push_tokens: rows with platform 'web' are browser
// subscriptions (endpoint + p256dh + auth, Pass 63) and go out as standard
// Web Push signed with the VAPID keys; every other row is an Expo token and
// goes through Expo's push API (free; 600 messages/second per project).
//
// GET: returns { vapidPublicKey } — the PUBLIC half of the VAPID pair, which
// the web app needs to subscribe. Public by design (no secret involved), so
// rotating the keys needs no app deploy; the app re-subscribes on mismatch.
//
// Quiet hours: nothing is pushed between 8 PM and 6 AM Mountain time — the
// in-app notification still lands and the bell still shows it. The one
// exception is 'task_reminder' (a Field Super's own calendar task reminder):
// they chose that time, so it pushes whenever it's due.
//
// Secrets (supabase secrets set …):
//   PUSH_WEBHOOK_SECRET   shared with private.app_settings.push_webhook_secret
//   VAPID_PUBLIC_KEY      Web Push key pair (`npx web-push generate-vapid-keys`);
//   VAPID_PRIVATE_KEY     without them web subscriptions are skipped
//   VAPID_SUBJECT         optional — mailto:/https: contact for the push
//                         services (default mailto:noreply@workerhub.ox-glass.com)
//   EXPO_ACCESS_TOKEN     optional — an Expo access token, if you turn on
//                         "Enhanced Security for Push Notifications" for the
//                         Expo project (expo.dev → project → Credentials)
//
// Deploy:  supabase functions deploy push-notification

import { createClient } from 'jsr:@supabase/supabase-js@2';

import { sendWebPush, VapidConfig } from './webpush.ts';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const QUIET_START_HOUR = 20; // 8 PM
const QUIET_END_HOUR = 6; // 6 AM
const TIME_ZONE = 'America/Denver';
/** A work alert older than this is no longer useful — the push service drops it. */
const WEB_PUSH_TTL_SECONDS = 12 * 60 * 60;
/** Keeps the encrypted payload well under the 4 KB push services accept. */
const MAX_BODY_CHARS = 600;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extra },
  });
}

interface NotificationRow {
  id?: string;
  recipient_id?: string;
  type?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown> | null;
  created_at?: string;
}

interface DeviceRow {
  token: string;
  platform: string | null;
  p256dh: string | null;
  auth: string | null;
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** The hour (0–23) right now in Mountain time. */
function mountainHour(): number {
  const h = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  return Number(h) % 24;
}

function vapidConfig(): VapidConfig | null {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  if (!publicKey || !privateKey) return null;
  return {
    publicKey,
    privateKey,
    subject: Deno.env.get('VAPID_SUBJECT') || 'mailto:noreply@workerhub.ox-glass.com',
  };
}

/** Send to the phones; returns counts and the tokens Expo says are gone. */
async function sendExpo(
  tokens: string[],
  row: NotificationRow,
  data: Record<string, unknown>
): Promise<{ sent: number; failed: number; dead: string[]; error?: string }> {
  // `data` carries what the app's notification router needs to open the
  // right screen on tap (same shape as the in-app row).
  const messages = tokens.map((to) => ({
    to,
    title: row.title,
    body: row.body ?? '',
    sound: 'default',
    channelId: 'default',
    priority: 'high',
    data,
  }));

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  try {
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(messages),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { sent: 0, failed: tokens.length, dead: [], error: `Expo push rejected: ${res.status} ${detail}` };
    }
    const result = (await res.json().catch(() => ({}))) as { data?: ExpoTicket[] };
    const tickets = result.data ?? [];
    // Devices Expo says are gone (uninstalled / permission revoked).
    const dead: string[] = [];
    tickets.forEach((ticket, i) => {
      if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
        dead.push(tokens[i]);
      }
    });
    return {
      sent: tickets.filter((t) => t.status === 'ok').length,
      failed: tickets.filter((t) => t.status === 'error').length,
      dead,
    };
  } catch (e) {
    return { sent: 0, failed: tokens.length, dead: [], error: `Expo push failed: ${String(e)}` };
  }
}

/** Send to the browsers; returns counts and the endpoints that no longer exist. */
async function sendWeb(
  devices: DeviceRow[],
  row: NotificationRow,
  data: Record<string, unknown>,
  vapid: VapidConfig
): Promise<{ sent: number; failed: number; dead: string[]; errors: string[] }> {
  const body = row.body ?? '';
  // The service worker (public/sw.js) reads exactly these fields.
  const payload = JSON.stringify({
    title: row.title,
    body: body.length > MAX_BODY_CHARS ? `${body.slice(0, MAX_BODY_CHARS - 1)}…` : body,
    tag: row.id ?? undefined,
    data,
  });
  const results = await Promise.all(
    devices.map((d) =>
      sendWebPush({ endpoint: d.token, p256dh: d.p256dh!, auth: d.auth! }, payload, vapid, {
        ttlSeconds: WEB_PUSH_TTL_SECONDS,
        urgency: 'high',
      })
    )
  );
  const dead: string[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.gone) dead.push(devices[i].token);
    else if (!r.ok) {
      // The token is client-supplied — a malformed one must not throw here
      // and fail the whole request (which would also skip the pruning).
      let host = 'invalid-endpoint';
      try {
        host = new URL(devices[i].token).host;
      } catch {
        // keep the placeholder
      }
      errors.push(`${host}: ${r.status} ${r.detail ?? ''}`.trim());
    }
  });
  return {
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    dead,
    errors,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  // The web app fetches the public VAPID key to subscribe.
  if (req.method === 'GET') {
    const vapid = vapidConfig();
    if (!vapid) return json({ error: 'Web push is not configured.' }, 404, CORS);
    return json({ vapidPublicKey: vapid.publicKey }, 200, {
      ...CORS,
      'Cache-Control': 'public, max-age=300',
    });
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  // 1. Shared-secret check — the only caller is the database trigger.
  const expected = Deno.env.get('PUSH_WEBHOOK_SECRET');
  const provided = req.headers.get('x-webhook-secret');
  if (!expected || !provided || provided !== expected) {
    return json({ error: 'Unauthorized.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'Function is missing Supabase environment.' }, 500);
  }

  const row = (await req.json().catch(() => ({}))) as NotificationRow;
  if (!row.recipient_id || !row.title) {
    return json({ error: 'recipient_id and title are required.' }, 400);
  }

  // 2. Quiet hours — skip the devices, keep the in-app row. A calendar task
  //    reminder is exempt: its owner picked that exact time on purpose.
  const hour = mountainHour();
  if (
    row.type !== 'task_reminder' &&
    (hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR)
  ) {
    return json({ ok: true, skipped: 'quiet-hours', hour });
  }

  // 3. The recipient's devices.
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: deviceRows, error: deviceErr } = await admin
    .from('push_tokens')
    .select('token, platform, p256dh, auth')
    .eq('worker_id', row.recipient_id);
  if (deviceErr) return json({ error: deviceErr.message }, 500);
  const devices = (deviceRows ?? []) as DeviceRow[];
  const webDevices = devices.filter((d) => d.platform === 'web' && d.p256dh && d.auth);
  const expoTokens = devices.filter((d) => d.platform !== 'web').map((d) => d.token);
  if (webDevices.length === 0 && expoTokens.length === 0) {
    return json({ ok: true, skipped: 'no-devices' });
  }

  const data = {
    notificationId: row.id ?? null,
    type: row.type ?? null,
    ...(row.data ?? {}),
  };

  // 4. Send both kinds at once.
  const vapid = vapidConfig();
  const [expo, web] = await Promise.all([
    expoTokens.length > 0 ? sendExpo(expoTokens, row, data) : null,
    webDevices.length > 0 && vapid ? sendWeb(webDevices, row, data, vapid) : null,
  ]);

  // 5. Prune devices that are gone.
  const dead = [...(expo?.dead ?? []), ...(web?.dead ?? [])];
  if (dead.length > 0) {
    await admin.from('push_tokens').delete().in('token', dead);
  }

  const summary = {
    ok: true,
    expo: expo && { sent: expo.sent, failed: expo.failed, error: expo.error },
    web:
      webDevices.length === 0
        ? null
        : vapid
          ? web && { sent: web.sent, failed: web.failed, errors: web.errors }
          : { skipped: 'VAPID keys not set' },
    pruned: dead.length,
  };
  if (web?.errors.length) console.warn('Web push failures:', web.errors);
  if (expo?.error) console.warn(expo.error);
  return json(summary);
});
