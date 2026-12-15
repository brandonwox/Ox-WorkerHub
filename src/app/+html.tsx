import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

import { pageBackgrounds } from '@/theme';

// The page behind the app. It shows wherever the app doesn't draw: on an
// installed iPhone app, iOS 26 tints its status-bar fade from it, and paints it
// in the strip iOS can leave below the app (a WebKit bug since iOS 26.1). Left
// unset it was white. The root layout keeps it in step with the theme.
const pageStyle = `html, body { background-color: var(--wh-page-bg, ${pageBackgrounds.dark}); }`;

// A saved light theme (oxwh.theme, see useAppStore) applies before the first
// paint, so a light-mode launch doesn't flash dark around the app.
const themeBoot = `try{if(localStorage.getItem('oxwh.theme')==='light'){document.documentElement.style.setProperty('--wh-page-bg','${pageBackgrounds.light}');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','${pageBackgrounds.light}')}}catch(e){}`;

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
        <meta name="theme-color" content={pageBackgrounds.dark} />
        <meta name="mobile-web-app-capable" content="yes" />

        {/* iOS Add to Home Screen */}
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Ox WorkerHub" />

        <ScrollViewStyleReset />
        <style id="wh-page-bg" dangerouslySetInnerHTML={{ __html: pageStyle }} />
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
