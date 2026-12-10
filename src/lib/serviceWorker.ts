import { Platform } from 'react-native';

/**
 * Web only: register public/sw.js so the installed app (PWA) opens with no
 * signal. Skipped in development — a worker caching Metro's dev bundles would
 * serve stale code between reloads.
 *
 * Once registered, the page hands the worker the files it already loaded
 * (fonts, icons) — they were fetched before the worker took control, so the
 * worker never saw them.
 *
 * When running as the installed app, it also asks the browser to keep this
 * site's storage (queued photos, cached data) instead of clearing it under
 * storage pressure. Not asked in a normal browser tab: Firefox shows a prompt
 * for it.
 */
export function registerServiceWorker(): void {
  if (Platform.OS !== 'web' || __DEV__) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const urls = performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter((u) => u.startsWith(window.location.origin));
        reg.active?.postMessage({ type: 'CACHE_URLS', urls });
      })
      .catch((e) => console.warn('Service worker registration failed:', e));

    if (runningInstalled()) {
      navigator.storage?.persist?.().catch(() => {});
    }
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/** True when opened from the home screen / app launcher rather than a browser tab. */
export function runningInstalled(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean })
    .standalone;
  return (
    iosStandalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}
