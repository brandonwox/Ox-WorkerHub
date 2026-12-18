// Minimal standard Web Push sender: RFC 8291 message encryption (aes128gcm)
// + RFC 8292 VAPID, on Web Crypto only — no npm dependency, so it runs the
// same in the Edge Function (Deno) and in a local Node test.
//
// VAPID keys are the usual base64url pair (`npx web-push generate-vapid-keys`):
// the 65-byte uncompressed P-256 public key and the 32-byte private scalar.

export interface WebPushSubscription {
  /** The push service URL the browser handed out (unique per install). */
  endpoint: string;
  /** The browser's P-256 public key, base64url. */
  p256dh: string;
  /** The browser's 16-byte auth secret, base64url. */
  auth: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: contact the push services can reach. */
  subject: string;
}

export interface WebPushResult {
  ok: boolean;
  status: number;
  /** The subscription no longer exists (unsubscribed / expired) — delete it. */
  gone: boolean;
  detail?: string;
}

const encoder = new TextEncoder();
/** Record size advertised in the header; one record always fits a push payload. */
const RECORD_SIZE = 4096;

export function b64urlDecode(input: string) {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function b64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(ikm), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: new Uint8Array(info) },
    key,
    bytes * 8
  );
  return new Uint8Array(bits);
}

/**
 * RFC 8291: encrypt `plaintext` for one browser subscription (single aes128gcm
 * record). `fixed` pins the sender key pair and salt — only for checking the
 * output against the RFC's worked example; real sends always use fresh ones.
 */
export async function encryptForSubscription(
  sub: Pick<WebPushSubscription, 'p256dh' | 'auth'>,
  plaintext: Uint8Array,
  fixed?: { localKeys: CryptoKeyPair; salt: Uint8Array }
) {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) {
    throw new Error('Malformed subscription keys');
  }
  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const local =
    fixed?.localKeys ??
    ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256)
  );

  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = fixed ? new Uint8Array(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // One (last) record: plaintext + 0x02 delimiter, no extra padding.
  const record = concat(plaintext, new Uint8Array([2]));
  if (record.length + 16 > RECORD_SIZE) throw new Error('Push payload too large');
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record)
  );

  // Header: salt(16) | record size (uint32 BE) | key id length | key id (our public key).
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

let signingKeyCache: { privateKey: string; key: CryptoKey } | null = null;

async function vapidSigningKey(vapid: VapidConfig): Promise<CryptoKey> {
  if (signingKeyCache?.privateKey === vapid.privateKey) return signingKeyCache.key;
  const pub = b64urlDecode(vapid.publicKey);
  const d = b64urlDecode(vapid.privateKey);
  if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) {
    throw new Error('VAPID keys are not a base64url P-256 pair');
  }
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: b64urlEncode(pub.slice(1, 33)),
      y: b64urlEncode(pub.slice(33, 65)),
      d: b64urlEncode(d),
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  signingKeyCache = { privateKey: vapid.privateKey, key };
  return key;
}

/** RFC 8292: the VAPID JWT for one push service origin (ES256, raw r||s signature). */
export async function vapidAuthorization(endpoint: string, vapid: VapidConfig): Promise<string> {
  const header = b64urlEncode(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: vapid.subject,
      })
    )
  );
  const unsigned = `${header}.${claims}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      await vapidSigningKey(vapid),
      encoder.encode(unsigned)
    )
  );
  const k = b64urlEncode(b64urlDecode(vapid.publicKey));
  return `vapid t=${unsigned}.${b64urlEncode(signature)}, k=${k}`;
}

/**
 * Whether `endpoint` looks like a real push service URL. The endpoint is
 * whatever the browser handed the app — i.e. client-supplied, stored by the
 * worker in push_tokens — and this function POSTs to it, so anything that
 * isn't a plain public https URL (an IP address, localhost, an internal
 * name, a custom port, embedded credentials) is refused rather than fetched.
 * Every real push service (FCM, Mozilla, Apple, Windows) passes.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // IP literals (v4 dotted, v6 bracketed) — push services always use names.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || host.includes(':')) {
    return false;
  }
  // Single-label and internal-only names.
  if (!host.includes('.')) return false;
  if (
    host === 'localhost' ||
    /\.(localhost|local|internal|intranet|lan|home|corp|test|invalid)$/.test(host)
  ) {
    return false;
  }
  return true;
}

/** Encrypt and POST one message to one browser. Never throws for HTTP failures. */
export async function sendWebPush(
  sub: WebPushSubscription,
  payload: string,
  vapid: VapidConfig,
  options: { ttlSeconds?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' } = {}
): Promise<WebPushResult> {
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 0, gone: false, detail: 'Refused: not a push service URL' };
  }
  try {
    const body = await encryptForSubscription(sub, encoder.encode(payload));
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      // Push services answer directly; never follow a redirect off the
      // checked host (it could point somewhere isAllowedPushEndpoint refuses).
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        TTL: String(options.ttlSeconds ?? 24 * 60 * 60),
        Urgency: options.urgency ?? 'high',
        Authorization: await vapidAuthorization(sub.endpoint, vapid),
      },
      body,
    });
    const ok = res.status >= 200 && res.status < 300;
    const detail = ok ? undefined : await res.text().catch(() => '');
    return { ok, status: res.status, gone: res.status === 404 || res.status === 410, detail };
  } catch (e) {
    return { ok: false, status: 0, gone: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
