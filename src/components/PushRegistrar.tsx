import * as Notifications from 'expo-notifications';
import { Router, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import {
  configureForegroundPresentation,
  registerPushToken,
} from '@/lib/pushNotifications';
import { PushTap, syncWebPush, takeLaunchTap, toPushTap } from '@/lib/webPush';
import { useAppStore } from '@/store/useAppStore';
import { AppNotification, NotificationType } from '@/types';
import { notificationTarget } from '@/utils/notificationNav';

/**
 * Mounted once in the root layout (renders nothing). Registers the device for
 * pushes whenever a real worker is signed in, and routes a TAP on a push to
 * the same screen the in-app notification opens (the work request, the job,
 * …) via utils/notificationNav — both for a tap while the app is running and
 * for the tap that launched it.
 *
 * Phones (native) use expo-notifications; web (the installed PWA, Pass 63)
 * uses the service worker + lib/webPush. The web branch mounts NO
 * expo-notifications hooks: `useLastNotificationResponse` calls a native-only
 * module that throws ERR_UNAVAILABLE in the browser, which took down the
 * whole React tree (blank white page on the website, 2026-09-08). The
 * platform check must happen BEFORE any expo-notifications hook runs, hence
 * the wrapper.
 */
export function PushRegistrar() {
  if (Platform.OS === 'web') return <WebPushRegistrar />;
  return <NativePushRegistrar />;
}

/** Open a tapped push's destination and mark its in-app row read. */
function openPushTap(router: Router, tap: PushTap, fallbackId: string): void {
  const { data } = tap;
  const state = useAppStore.getState();
  const shaped: AppNotification = {
    id: typeof data.notificationId === 'string' ? data.notificationId : fallbackId,
    recipientId: state.authWorker?.id ?? '',
    type: (typeof data.type === 'string' ? data.type : 'schedule_change') as NotificationType,
    title: tap.title,
    body: tap.body,
    data,
    read: true,
    createdAt: new Date().toISOString(),
  };
  if (typeof data.notificationId === 'string') {
    state.markNotificationRead(shaped.id);
  }
  const target = notificationTarget(shaped, state.authWorker?.role ?? null);
  if (target) {
    router.push({ pathname: target.pathname as never, params: target.params });
  }
}

function NativePushRegistrar() {
  const authWorker = useAppStore((s) => s.authWorker);
  const router = useRouter();
  // The response that launched a cold-started app (null while running).
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledResponseIds = useRef(new Set<string>());

  // Foreground presentation rule, once.
  useEffect(() => {
    configureForegroundPresentation();
  }, []);

  // Register (or re-register) for the signed-in worker.
  useEffect(() => {
    if (!authWorker) return;
    void registerPushToken(authWorker.id);
  }, [authWorker?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tap → open the notification's destination.
  const open = (response: Notifications.NotificationResponse) => {
    const key = response.notification.request.identifier;
    if (handledResponseIds.current.has(key)) return;
    handledResponseIds.current.add(key);
    const content = response.notification.request.content;
    openPushTap(
      router,
      {
        title: content.title ?? '',
        body: content.body ?? '',
        data: (content.data ?? {}) as Record<string, unknown>,
      },
      key
    );
  };

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [authWorker?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!lastResponse || !authWorker) return;
    open(lastResponse);
  }, [lastResponse, authWorker?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

/** Let the landing redirects (index → role home) settle before routing a tap. */
const WEB_TAP_DELAY_MS = 300;

function WebPushRegistrar() {
  const authWorker = useAppStore((s) => s.authWorker);
  const router = useRouter();
  // A tap that arrived while signed out (or cold-started the app) waits here.
  const pendingTap = useRef<PushTap | null>(takeLaunchTap());

  // Keep this browser's subscription linked to the signed-in worker (only if
  // notifications were already allowed here — never prompts), then route a
  // waiting tap.
  useEffect(() => {
    if (!authWorker) return;
    void syncWebPush(authWorker.id);
    const tap = pendingTap.current;
    if (!tap) return;
    pendingTap.current = null;
    const timer = setTimeout(
      () => openPushTap(router, tap, `push-${Date.now()}`),
      WEB_TAP_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [authWorker?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tap while the app is open: sw.js focuses this window and posts the tap.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const container = navigator.serviceWorker;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; payload?: unknown } | null;
      if (msg?.type !== 'PUSH_CLICK') return;
      const tap = toPushTap(msg.payload);
      if (!tap) return;
      if (useAppStore.getState().authWorker) {
        openPushTap(router, tap, `push-${Date.now()}`);
      } else {
        pendingTap.current = tap;
      }
    };
    container.addEventListener('message', onMessage);
    // Deliver messages queued before this listener existed (addEventListener
    // alone doesn't start the queue).
    container.startMessages();
    return () => container.removeEventListener('message', onMessage);
  }, [router]);

  return null;
}
