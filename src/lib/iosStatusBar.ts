import { Platform } from 'react-native';

import { pageBackgrounds, ThemeScheme } from '@/theme';

/*
 * The status bar on an installed iPhone/iPad app (html.wh-ios-solid-bar, see
 * +html.tsx) is filled with the color of the full-screen box behind the app,
 * which follows the theme. But iOS picks that color when the app opens and
 * keeps it: switching the theme while the app is open left the old color
 * there — a dark bar over a light app. So once a switch has been saved, the
 * app reloads; +html.tsx's boot script applies the saved theme before the
 * first paint, and iOS picks the bar color from the new theme.
 */

/** The page color the app opened with — what iOS colored the bar from. */
const launchColor: string | null = (() => {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  try {
    return getComputedStyle(document.documentElement).backgroundColor;
  } catch {
    return null;
  }
})();

/** "#FEFEFE" → "rgb(254, 254, 254)" (how getComputedStyle reports it). */
function hexToRgb(hex: string): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

// One reload per theme per session: if the boot script ever stopped applying
// the saved theme, reloading would come back in the old color and reload
// again forever. sessionStorage survives the reload.
const RELOADED_FOR_KEY = 'wh-status-bar-reloaded-for';

/**
 * After a theme switch has been saved: in the installed iPhone/iPad app,
 * reload so the status bar takes the new theme's color. Does nothing
 * anywhere else (Android and browsers recolor live), or when the theme
 * already matches what the app opened with (e.g. the saved theme being
 * re-applied at startup).
 */
export function recolorIosStatusBar(scheme: ThemeScheme): void {
  if (!launchColor || typeof window === 'undefined') return;
  if (!document.documentElement.classList.contains('wh-ios-solid-bar')) return;
  if (launchColor === hexToRgb(pageBackgrounds[scheme])) return;
  try {
    if (sessionStorage.getItem(RELOADED_FOR_KEY) === scheme) return;
    sessionStorage.setItem(RELOADED_FOR_KEY, scheme);
  } catch {
    return;
  }
  window.location.reload();
}
