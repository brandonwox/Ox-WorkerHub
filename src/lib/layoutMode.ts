import { Platform } from 'react-native';

/**
 * Which UI this session shows (Pass 64):
 *  - 'mobile'  — the phone tabs ((mobile) route group).
 *  - 'desktop' — the web console ((desktop) route group).
 *
 * Native builds are always 'mobile'. On web — now that the installed web app
 * (PWA) is the phone app (2026-12-09) — a PHONE gets 'mobile': a touch screen
 * whose short side is under 600 px. Everything else (computers, tablets)
 * keeps the console. Decided ONCE when the app loads, so resizing a desktop
 * window never flips the layout mid-session.
 *
 * `Platform.OS === 'web'` still means "running in a browser" (file system,
 * blob urls, no in-app camera…); "is this the desktop console?" questions use
 * usesDesktopLayout() instead.
 *
 * To try the other layout on a computer, open any page with ?layout=mobile
 * (or ?layout=desktop). It's remembered in that browser until ?layout=auto.
 */
export type LayoutMode = 'mobile' | 'desktop';

const OVERRIDE_KEY = 'oxwh.layout';
const PHONE_MAX_SHORT_SIDE = 600;

function decideLayout(): LayoutMode {
  if (Platform.OS !== 'web') return 'mobile';
  // Static rendering (no window): the console; the client decides for real.
  if (typeof window === 'undefined') return 'desktop';
  try {
    const requested = new URLSearchParams(window.location.search).get('layout');
    if (requested === 'mobile' || requested === 'desktop') {
      window.localStorage.setItem(OVERRIDE_KEY, requested);
    } else if (requested === 'auto') {
      window.localStorage.removeItem(OVERRIDE_KEY);
    }
    const saved = window.localStorage.getItem(OVERRIDE_KEY);
    if (saved === 'mobile' || saved === 'desktop') return saved;
  } catch {
    // Storage blocked — fall through to the device check.
  }
  const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const shortSide =
    Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) ||
    Math.min(window.innerWidth, window.innerHeight);
  return touch && shortSide < PHONE_MAX_SHORT_SIDE ? 'mobile' : 'desktop';
}

const LAYOUT: LayoutMode = decideLayout();

/** True for the web console; false for the phone tabs (native, or a phone browser). */
export function usesDesktopLayout(): boolean {
  return LAYOUT === 'desktop';
}

/** True for a phone running the web app (the PWA): phone tabs, browser runtime. */
export function isPhoneWeb(): boolean {
  return Platform.OS === 'web' && LAYOUT === 'mobile';
}
