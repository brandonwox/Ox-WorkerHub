import { Platform } from 'react-native';

import { getSupabase } from '@/integrations/supabase/client';
import { supabaseConfig } from '@/integrations/supabase/config';
import { runningInstalled } from '@/lib/serviceWorker';

/**
 * Web push for the installed web app (PWA) — the web counterpart of
 * pushNotifications.ts (Pass 63). The browser's push subscription (endpoint +
 * keys) is stored in public.push_tokens with platform 'web', and the
 * push-notification Edge Function sends to it as standard Web Push; the
 * service worker (public/sw.js) shows it and routes a tap back into the app.
 *
 * Turning it on must come from a TAP (Safari only shows the permission prompt
 * during a user gesture), so the UI calls prepareWebPush() ahead of time and
 * enableWebPush() as the first thing in the press handler. After that,
 * syncWebPush() keeps the subscription linked to whoever is signed in on
 * every app open, without prompting. Nothing here ever throws into the UI.
 */

export type WebPushStatus =
  /** Not a browser that can do web push (or a dev build — no service worker). */
  | 'unsupported'
  /** iPhone/iPad in Safari: web push only works once added to the Home Screen. */
  | 'needs-install'
  /** The server isn't set up for web push yet (no VAPID key) or can't be reached. */
  | 'unavailable'
  /** Notifications were refused — only the browser/phone settings can undo it. */
  | 'blocked'
  /** Can be turned on (needs a tap). */
  | 'off'
  | 'on';

export interface PreparedWebPush {
  registration: ServiceWorkerRegistration;
  vapidKey: string;
}

/** What a notification tap carries (sw.js posts exactly this shape). */
export interface PushTap {
  title: string;
  body: string;
  data: Record<string, unknown>;
}

function isWeb(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined';
}

/** iPhone / iPad (iPadOS reports itself as a Mac with touch). */
function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function browserCanPush(): boolean {
  return (
    isWeb() &&
    !__DEV__ &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function b64urlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let vapidKeyRequest: Promise<string | null> | null = null;

/**
 * The server's PUBLIC VAPID key (GET on the push-notification function), or
 * null when web push isn't configured / reachable. Cached for the session; a
 * miss is retried on the next call.
 */
function fetchVapidKey(): Promise<string | null> {
  if (!vapidKeyRequest) {
    const { url } = supabaseConfig();
    const request = fetch(`${url}/functions/v1/push-notification`)
      .then(async (res) =>
        res.ok
          ? (((await res.json()) as { vapidPublicKey?: string }).vapidPublicKey ?? null)
          : null
      )
      .catch(() => null);
    vapidKeyRequest = request;
    void request.then((key) => {
      if (!key && vapidKeyRequest === request) vapidKeyRequest = null;
    });
  }
  return vapidKeyRequest;
}

/** The active service worker registration, or null if none shows up in time. */
function readyRegistration(timeoutMs = 10_000): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

function sameKey(sub: PushSubscription, vapidKey: string): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return true; // browser doesn't say — assume it's ours
  return bytesToB64url(new Uint8Array(current)) === bytesToB64url(b64urlToBytes(vapidKey));
}

function subscribe(prepared: PreparedWebPush): Promise<PushSubscription> {
  return prepared.registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: b64urlToBytes(prepared.vapidKey),
  });
}

/**
 * Get everything a tap needs ready (registration + key), so the tap handler's
 * first await is the subscribe call itself. Also drops a subscription made
 * with an older key (keys rotated) so a fresh one can be made.
 */
export async function prepareWebPush(): Promise<PreparedWebPush | null> {
  if (!browserCanPush()) return null;
  try {
    const [registration, vapidKey] = await Promise.all([readyRegistration(), fetchVapidKey()]);
    if (!registration || !vapidKey) return null;
    const existing = await registration.pushManager.getSubscription();
    if (existing && !sameKey(existing, vapidKey)) await existing.unsubscribe();
    return { registration, vapidKey };
  } catch {
    return null;
  }
}

/** Where this browser stands (for the Settings row / banner). */
export async function webPushStatus(prepared: PreparedWebPush | null): Promise<WebPushStatus> {
  if (!isWeb()) return 'unsupported';
  if (isAppleMobile() && !runningInstalled()) return 'needs-install';
  if (!browserCanPush()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (!prepared) return 'unavailable';
  if (Notification.permission !== 'granted') return 'off';
  try {
    return (await prepared.registration.pushManager.getSubscription()) ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

type SaveResult = 'ok' | 'forbidden' | 'error';

/** Store the subscription for `workerId` (one row per browser, keyed by endpoint). */
async function saveSubscription(sub: PushSubscription, workerId: string): Promise<SaveResult> {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) return 'error';
  try {
    const { error } = await getSupabase().from('push_tokens').upsert(
      {
        token: json.endpoint,
        worker_id: workerId,
        platform: 'web',
        p256dh,
        auth,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'token' }
    );
    if (!error) return 'ok';
    console.warn('Web push registration failed:', error.message);
    // RLS: the row belongs to another worker (a shared computer whose last
    // user never signed out).
    return error.code === '42501' ? 'forbidden' : 'error';
  } catch (e) {
    console.warn('Web push registration failed:', e);
    return 'error';
  }
}

/**
 * Save, and if this browser's endpoint is still linked to another worker,
 * swap to a fresh subscription (new endpoint) and save that instead. The old
 * endpoint stops working and is pruned the next time something is sent to it.
 */
async function saveOrReplace(
  sub: PushSubscription,
  workerId: string,
  prepared: PreparedWebPush
): Promise<boolean> {
  const first = await saveSubscription(sub, workerId);
  if (first !== 'forbidden') return first === 'ok';
  try {
    await sub.unsubscribe();
    return (await saveSubscription(await subscribe(prepared), workerId)) === 'ok';
  } catch {
    return false;
  }
}

/**
 * Turn web push on for `workerId`. MUST be the first await of a tap handler —
 * the subscribe call itself shows the permission prompt.
 */
export async function enableWebPush(
  workerId: string,
  prepared: PreparedWebPush
): Promise<WebPushStatus> {
  let sub: PushSubscription;
  try {
    sub = await subscribe(prepared);
  } catch (e) {
    console.warn('Web push subscribe failed:', e);
    return Notification.permission === 'denied' ? 'blocked' : 'off';
  }
  return (await saveOrReplace(sub, workerId, prepared)) ? 'on' : 'off';
}

/** Turn web push off on this browser (unsubscribe + forget the row). */
export async function disableWebPush(): Promise<void> {
  if (!browserCanPush()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const sub = await registration?.pushManager.getSubscription();
    if (!sub) return;
    await getSupabase().from('push_tokens').delete().eq('token', sub.endpoint);
    await sub.unsubscribe();
  } catch (e) {
    console.warn('Turning web push off failed:', e);
  }
}

/**
 * Sign-out: forget this browser's row while the session can still delete it
 * (RLS-owned). The browser subscription is kept, so the next worker to sign in
 * here is linked automatically if they had notifications on.
 */
export async function unlinkWebPush(): Promise<void> {
  if (!browserCanPush()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const sub = await registration?.pushManager.getSubscription();
    if (sub) await getSupabase().from('push_tokens').delete().eq('token', sub.endpoint);
  } catch (e) {
    console.warn('Web push unlink failed:', e);
  }
}

/**
 * App open / sign-in: if notifications are allowed here, make sure this
 * browser is subscribed and stored for `workerId`. Never prompts.
 */
export async function syncWebPush(workerId: string): Promise<void> {
  if (!browserCanPush() || Notification.permission !== 'granted') return;
  const prepared = await prepareWebPush();
  if (!prepared) return;
  try {
    const sub =
      (await prepared.registration.pushManager.getSubscription()) ?? (await subscribe(prepared));
    await saveOrReplace(sub, workerId, prepared);
  } catch (e) {
    console.warn('Web push sync failed:', e);
  }
}

/** Shape whatever sw.js sent into a PushTap (it's data from the push payload). */
export function toPushTap(raw: unknown): PushTap | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const data = r.data && typeof r.data === 'object' ? (r.data as Record<string, unknown>) : {};
  return {
    title: typeof r.title === 'string' ? r.title : '',
    body: typeof r.body === 'string' ? r.body : '',
    data,
  };
}

/**
 * A notification tap that cold-started the app: sw.js opens /?wh_push=<json>.
 * Read once when this module loads (before the router redirects away from
 * the landing URL) and stripped from the address bar.
 */
let launchTap: PushTap | null = (() => {
  if (!isWeb()) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('wh_push');
    if (!raw) return null;
    params.delete('wh_push');
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`
    );
    return toPushTap(JSON.parse(raw));
  } catch {
    return null;
  }
})();

/** The cold-start tap, handed out once. */
export function takeLaunchTap(): PushTap | null {
  const tap = launchTap;
  launchTap = null;
  return tap;
}
