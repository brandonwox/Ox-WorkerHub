import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

import { pageBackgrounds } from '@/theme';

const lightBg = pageBackgrounds.light;

/*
 * Page-level CSS.
 * - html/body color: the page behind the app. Left unset it was white, and on
 *   an installed iPhone app iOS shows it anywhere the app doesn't reach. The
 *   root layout keeps --wh-page-bg in step with the theme.
 *
 * The status bar on an installed iPhone/iPad app (iOS 26+): iOS draws its own
 * soft blur under the status bar, fading ~40 pt down over the app. WebKit
 * skips it and fills the status bar with one solid color instead when it finds
 * an opaque, full-width, fixed/sticky box at the top edge of the page — but it
 * only runs that check when the status bar style is NOT black-translucent
 * (that style tells it nothing covers the page). So the meta tag below is
 * "default", and in the installed app #root becomes that fixed, opaque,
 * full-screen box (html.wh-ios-solid-bar). The app starts just below the
 * status bar, where its content already sat — nothing moves down.
 *
 * iOS keeps the style an app was added with, so phones added BEFORE this
 * change stay black-translucent until the app is deleted and re-added. For
 * those (html.wh-ios-app without wh-ios-solid-bar) the earlier height fix
 * stays: iOS sizes the page about one status-bar height short of the screen
 * (WebKit bug), so html and react-native-web modals ([aria-modal], a fixed box
 * with bottom: 0) grow by the measured shortfall (--wh-extra-height /
 * --wh-fixed-extra, see iPhoneFit). Zero everywhere else.
 *
 * touch-action: manipulation turns off double-tap-to-zoom on phones (pinch is
 * handled by noZoom below).
 */
const pageStyle = `
html, body { background-color: var(--wh-page-bg, ${lightBg}); touch-action: manipulation; }
html { height: calc(100% + var(--wh-extra-height, 0px)); }
[aria-modal="true"] { bottom: calc(0px - var(--wh-fixed-extra, 0px)) !important; }
html.wh-ios-solid-bar #root {
  position: fixed; top: 0; right: 0; bottom: 0; left: 0;
  background-color: var(--wh-page-bg, ${lightBg});
}
`;

// A saved dark theme (oxwh.theme.v2, see useAppStore) applies before the first
// paint, so a dark-mode launch doesn't flash light around the app.
const themeBoot = `try{if(localStorage.getItem('oxwh.theme.v2')==='dark'){document.documentElement.style.setProperty('--wh-page-bg','${pageBackgrounds.dark}');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','${pageBackgrounds.dark}')}}catch(e){}`;

/*
 * Installed iPhone/iPad app only (navigator.standalone). Reads the status-bar
 * inset to tell which status bar style the app was added with:
 * - 0 (style "default", the opaque bar): mark html.wh-ios-solid-bar and leave
 *   the height alone.
 * - > 0 (black-translucent, apps added before the switch): measure how far
 *   short of the screen the page and a fixed box come and grow them by
 *   exactly that. Self-calibrating — 0 when iOS gets it right; a shortfall
 *   over 120px isn't this bug (e.g. the keyboard is up), so it's left alone.
 *   Also undoes the scroll iOS can leave behind when a field near the bottom
 *   loses focus, since the page is then taller than iOS thinks the screen is.
 * The probes hang off <html> so they can be measured before <body> exists.
 */
const iPhoneFit = `(function(){
  if (navigator.standalone !== true) return;
  var root = document.documentElement;
  root.classList.add('wh-ios-app');
  function probe(css) {
    var d = document.createElement('div');
    d.setAttribute('aria-hidden', 'true');
    d.style.cssText = 'visibility:hidden;pointer-events:none;width:0;left:0;top:0;' + css;
    root.appendChild(d);
    return d;
  }
  var inset = probe('position:absolute;height:env(safe-area-inset-top,0px)');
  var fixed = probe('position:fixed;bottom:0');
  function full() {
    var a = screen.width, b = screen.height;
    return window.matchMedia('(orientation: landscape)').matches ? Math.min(a, b) : Math.max(a, b);
  }
  function put(name, gap) {
    if (gap >= 0 && gap <= 120) root.style.setProperty(name, gap + 'px');
  }
  function fit() {
    if (inset.offsetHeight === 0) {
      root.classList.add('wh-ios-solid-bar');
      root.style.setProperty('--wh-extra-height', '0px');
      root.style.setProperty('--wh-fixed-extra', '0px');
      return;
    }
    root.classList.remove('wh-ios-solid-bar');
    var f = full();
    put('--wh-extra-height', f - root.clientHeight);
    put('--wh-fixed-extra', f - fixed.offsetHeight);
  }
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
  document.addEventListener('focusout', function () {
    setTimeout(function () { if (window.scrollY) window.scrollTo(0, 0); }, 100);
  });
})();`;

/*
 * No page zoom on phones and tablets (touch screens only — a computer keeps
 * its browser zoom). Android honors user-scalable=no in the viewport tag; iOS
 * ignores it for pinches, so the pinch is cancelled here:
 * - gesturestart/gesturechange are WebKit's pinch events; cancelling them
 *   stops the page zoom.
 * - a two-finger touchmove whose scale isn't 1 is a pinch; cancelled too.
 * - if a zoom slips through anyway, it's undone as soon as the fingers lift
 *   (re-applying the viewport tag makes iOS snap back to scale 1).
 * The photo viewer's own pinch-to-zoom is the gesture library's (pointer
 * events on a touch-action: none box), not the browser's, so it still works.
 */
const noZoom = `(function(){
  if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) return;
  function stop(e) { e.preventDefault(); }
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('touchmove', function (e) {
    if (typeof e.scale === 'number' && e.scale !== 1) e.preventDefault();
  }, { passive: false });
  function unzoom() {
    var vv = window.visualViewport;
    if (!vv || vv.scale <= 1.01) return;
    var m = document.querySelector('meta[name="viewport"]');
    if (!m) return;
    var c = m.getAttribute('content') || '';
    m.setAttribute('content', c + ', minimum-scale=1');
    setTimeout(function () { m.setAttribute('content', c); }, 50);
  }
  document.addEventListener('touchend', function (e) {
    if (e.touches.length === 0) setTimeout(unzoom, 0);
  });
  document.addEventListener('gestureend', function () { setTimeout(unzoom, 0); });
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
          content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, shrink-to-fit=no, viewport-fit=cover"
        />

        {/* PWA */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="theme-color" content={lightBg} />
        <meta name="mobile-web-app-capable" content="yes" />

        {/* iOS Add to Home Screen */}
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        {/* "default", not black-translucent — see the status-bar note above pageStyle. */}
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Ox WorkerHub" />

        <ScrollViewStyleReset />
        <style id="wh-page-bg" dangerouslySetInnerHTML={{ __html: pageStyle }} />
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
        <script dangerouslySetInnerHTML={{ __html: iPhoneFit }} />
        <script dangerouslySetInnerHTML={{ __html: noZoom }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
