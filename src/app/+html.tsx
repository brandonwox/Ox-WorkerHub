import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

import { pageBackgrounds } from '@/theme';

const darkBg = pageBackgrounds.dark;

/*
 * Page-level CSS.
 * - html/body color: the page behind the app. Left unset it was white, and on
 *   an installed iPhone app iOS 26 tints its status-bar fade from it and shows
 *   it anywhere the app doesn't reach. The root layout keeps --wh-page-bg in
 *   step with the theme.
 * - html height: grown by --wh-extra-height, which iPhoneFit (below) measures.
 *   iOS 26 can size an installed web app's page about one status-bar height
 *   shorter than the screen (WebKit bug), which left the tab bar floating above
 *   an empty band. Zero everywhere else, so nothing changes there.
 * - [aria-modal]: react-native-web's Modal (sheets, viewers) is a fixed box
 *   with bottom: 0, so it can come up short the same way — --wh-fixed-extra.
 * - #wh-status-plate: a solid strip exactly the status bar's height, in the
 *   app's color. With nothing solid there, iOS 26 draws its own blur/fade
 *   under the status bar over the top of the app; Safari takes the color of a
 *   fixed element at the top edge instead. It never covers app content — the
 *   screens already start below the status bar. Modals (z-index 9999) sit
 *   above it. Zero height wherever there's no status-bar inset.
 */
const pageStyle = `
html, body { background-color: var(--wh-page-bg, ${darkBg}); }
html { height: calc(100% + var(--wh-extra-height, 0px)); }
[aria-modal="true"] { bottom: calc(0px - var(--wh-fixed-extra, 0px)) !important; }
#wh-status-plate {
  position: fixed; top: 0; left: 0; right: 0; z-index: 100;
  height: env(safe-area-inset-top, 0px);
  background-color: var(--wh-status-bg, var(--wh-page-bg, ${darkBg}));
}
`;

// A saved light theme (oxwh.theme, see useAppStore) applies before the first
// paint, so a light-mode launch doesn't flash dark around the app.
const themeBoot = `try{if(localStorage.getItem('oxwh.theme')==='light'){document.documentElement.style.setProperty('--wh-page-bg','${pageBackgrounds.light}');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','${pageBackgrounds.light}')}}catch(e){}`;

/*
 * Installed iPhone/iPad app only (navigator.standalone): measure how far short
 * of the screen the page and a fixed box come, and grow them by exactly that.
 * Self-calibrating — when iOS gets it right the shortfall is 0. A shortfall
 * over 120px isn't this bug (e.g. the keyboard is up), so it's left alone.
 * Also undoes the scroll iOS can leave behind when a field near the bottom
 * loses focus, now that the page is taller than iOS thinks the screen is.
 */
const iPhoneFit = `(function(){
  if (navigator.standalone !== true) return;
  var root = document.documentElement;
  var probe = null;
  function full() {
    var a = screen.width, b = screen.height;
    return window.matchMedia('(orientation: landscape)').matches ? Math.min(a, b) : Math.max(a, b);
  }
  function put(name, gap) {
    if (gap >= 0 && gap <= 120) root.style.setProperty(name, gap + 'px');
  }
  function fit() {
    var f = full();
    put('--wh-extra-height', f - root.clientHeight);
    if (probe) put('--wh-fixed-extra', f - probe.offsetHeight);
  }
  fit();
  document.addEventListener('DOMContentLoaded', function () {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
    fit();
  });
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
  document.addEventListener('focusout', function () {
    setTimeout(function () { if (window.scrollY) window.scrollTo(0, 0); }, 100);
  });
})();`;

// Custom HTML shell for web static export. This wraps every page at build
// time and only runs on web — native platforms ignore this file entirely.
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover"
        />

        {/* PWA */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="theme-color" content={darkBg} />
        <meta name="mobile-web-app-capable" content="yes" />

        {/* iOS Add to Home Screen */}
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Ox WorkerHub" />

        <ScrollViewStyleReset />
        <style id="wh-page-bg" dangerouslySetInnerHTML={{ __html: pageStyle }} />
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
        <script dangerouslySetInnerHTML={{ __html: iPhoneFit }} />
      </head>
      <body>
        <div id="wh-status-plate" aria-hidden="true" />
        {children}
      </body>
    </html>
  );
}
