import AsyncStorage from '@react-native-async-storage/async-storage';
import { Feather } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  disableWebPush,
  enableWebPush,
  prepareWebPush,
  PreparedWebPush,
  webPushStatus,
  WebPushStatus,
} from '@/lib/webPush';
import { useAppStore } from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';

/**
 * Web push controls for the installed web app (Pass 63): a row in Settings →
 * Notifications, and a dismissible banner under the console's top bar while
 * notifications are off on this device. Both render nothing on phones
 * (native) and for the Developer's local identities (no auth session to own
 * the push row).
 */

const BANNER_DISMISSED_KEY = 'oxwh.webPushBannerDismissed';

// One status shared by every mounted control, so turning push on in Settings
// also hides the banner (and vice versa).
let sharedStatus: WebPushStatus | null = null;
const statusListeners = new Set<(s: WebPushStatus) => void>();
function publishStatus(next: WebPushStatus): void {
  sharedStatus = next;
  statusListeners.forEach((listener) => listener(next));
}

function useWebPush() {
  const authWorker = useAppStore((s) => s.authWorker);
  const [status, setLocalStatus] = useState<WebPushStatus | null>(sharedStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prepared = useRef<PreparedWebPush | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    statusListeners.add(setLocalStatus);
    let alive = true;
    void (async () => {
      prepared.current = await prepareWebPush();
      const next = await webPushStatus(prepared.current);
      if (alive) publishStatus(next);
    })();
    return () => {
      alive = false;
      statusListeners.delete(setLocalStatus);
    };
  }, []);

  // Must stay synchronous up to enableWebPush: its first await is the
  // permission prompt, which Safari only shows during the tap.
  const turnOn = () => {
    if (!authWorker || !prepared.current || busy) return;
    setBusy(true);
    setError(null);
    enableWebPush(authWorker.id, prepared.current)
      .then((next) => {
        publishStatus(next);
        if (next === 'off') {
          setError("Couldn't turn notifications on. Check your connection and try again.");
        }
      })
      .finally(() => setBusy(false));
  };

  const turnOff = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    disableWebPush()
      .then(() => webPushStatus(prepared.current))
      .then(publishStatus)
      .finally(() => setBusy(false));
  };

  return { status, busy, error, turnOn, turnOff, signedIn: Boolean(authWorker) };
}

const STATUS_TEXT: Record<Exclude<WebPushStatus, 'unsupported'>, string> = {
  on: 'On for this device. New assignments, schedule changes and other alerts show up even when the app is closed.',
  off: 'Get alerts on this device for new assignments, schedule changes and other updates, even when the app is closed.',
  'needs-install':
    'On iPhone and iPad, add WorkerHub to your Home Screen first (Share → Add to Home Screen), then open it from there to turn on notifications.',
  blocked:
    'Notifications are blocked for WorkerHub on this device. Allow them in your browser or phone settings, then reopen the app.',
  unavailable: "Device notifications aren't available right now. Try again later.",
};

/** Settings → Notifications: this device's push status with a Turn on / off button. */
export function WebPushSettingsRow() {
  const { status, busy, error, turnOn, turnOff, signedIn } = useWebPush();
  if (Platform.OS !== 'web' || !signedIn || !status || status === 'unsupported') {
    return null;
  }
  return (
    <View style={styles.row}>
      <View style={styles.rowHeader}>
        <Feather
          name={status === 'on' ? 'bell' : 'bell-off'}
          size={16}
          color={status === 'on' ? colors.success : colors.textSecondary}
        />
        <Text style={styles.rowTitle}>Notifications on this device</Text>
      </View>
      <Text style={styles.rowText}>{STATUS_TEXT[status]}</Text>
      {status === 'off' && (
        <Pressable
          style={({ pressed }) => [styles.primaryButton, (pressed || busy) && styles.pressed]}
          onPress={turnOn}
          disabled={busy}
        >
          <Text style={styles.primaryText}>{busy ? 'Turning on…' : 'Turn on notifications'}</Text>
        </Pressable>
      )}
      {status === 'on' && (
        <Pressable
          style={({ pressed }) => [styles.secondaryButton, (pressed || busy) && styles.pressed]}
          onPress={turnOff}
          disabled={busy}
        >
          <Text style={styles.secondaryText}>{busy ? 'Turning off…' : 'Turn off on this device'}</Text>
        </Pressable>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/**
 * A nudge while notifications are off on this device: a strip under the
 * console's top bar ('bar'), or a card above the phone layout's tab bar
 * ('card'). On an iPhone/iPad in Safari (not yet added to the Home Screen) it
 * explains that step instead, since web push only works there once installed.
 */
export function WebPushBanner({ variant = 'bar' }: { variant?: 'bar' | 'card' }) {
  const { status, busy, error, turnOn, signedIn } = useWebPush();
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    AsyncStorage.getItem(BANNER_DISMISSED_KEY)
      .then((v) => setDismissed(v === '1'))
      .catch(() => setDismissed(false));
  }, []);

  const needsInstall = status === 'needs-install';
  if (Platform.OS !== 'web' || !signedIn || dismissed) return null;
  if (status !== 'off' && !needsInstall) return null;

  const dismiss = () => {
    setDismissed(true);
    AsyncStorage.setItem(BANNER_DISMISSED_KEY, '1').catch(() => {});
  };

  return (
    <View style={variant === 'card' ? styles.bannerCard : styles.banner}>
      <Feather name="bell" size={16} color={colors.primary} />
      <Text style={styles.bannerText} numberOfLines={needsInstall ? 3 : 2}>
        {needsInstall
          ? 'To get job alerts on this phone, add WorkerHub to your Home Screen: tap Share, then Add to Home Screen, and open it from there.'
          : (error ?? 'Turn on notifications to get job and schedule alerts on this device.')}
      </Text>
      {!needsInstall && (
        <Pressable
          style={({ pressed }) => [styles.bannerButton, (pressed || busy) && styles.pressed]}
          onPress={turnOn}
          disabled={busy}
        >
          <Text style={styles.primaryText}>{busy ? 'Turning on…' : 'Turn on'}</Text>
        </Pressable>
      )}
      <Pressable
        hitSlop={10}
        onPress={dismiss}
        accessibilityLabel="Dismiss"
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        <Feather name="x" size={16} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    row: {
      gap: spacing.sm,
      paddingBottom: spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    rowHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    rowTitle: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 14,
    },
    rowText: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 12,
      lineHeight: 17,
    },
    primaryButton: {
      alignSelf: 'flex-start',
      backgroundColor: colors.primary,
      borderRadius: radii.pill,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
      marginTop: spacing.xs,
    },
    primaryText: {
      color: colors.textOnAccent,
      fontFamily: fonts.semiBold,
      fontSize: 13,
    },
    secondaryButton: {
      alignSelf: 'flex-start',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.pill,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
      marginTop: spacing.xs,
    },
    secondaryText: {
      color: colors.textSecondary,
      fontFamily: fonts.semiBold,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.85,
    },
    error: {
      color: colors.danger,
      fontFamily: fonts.medium,
      fontSize: 12,
    },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.xl,
      backgroundColor: colors.primaryDim,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    bannerCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginHorizontal: spacing.lg,
      marginTop: spacing.xs,
      paddingVertical: spacing.sm + 2,
      paddingHorizontal: spacing.lg,
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.primary,
    },
    bannerText: {
      flex: 1,
      color: colors.textPrimary,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    bannerButton: {
      backgroundColor: colors.primary,
      borderRadius: radii.pill,
      paddingVertical: spacing.xs + 2,
      paddingHorizontal: spacing.lg,
    },
  })
);
