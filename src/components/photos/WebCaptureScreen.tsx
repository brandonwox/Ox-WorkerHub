import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  captureJobMediaWeb,
  pickJobPhotos,
  PickedJobMedia,
} from '@/lib/photoCapture';
import { useAppStore } from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';

interface Props {
  /** Unset for a standalone work request's photos (no parent job). */
  jobId?: string;
  workRequestId?: string;
  issueId?: string;
  taskId?: string;
  /** What the photos are for (job name), shown as the title. */
  title: string;
  /** Optional second line (e.g. "Task: …"). */
  subtitle?: string;
}

interface Added {
  id: string;
  uri: string;
  isVideo: boolean;
}

/**
 * The /camera/[jobId] screen on a phone running the web app (Pass 64) — the
 * stand-in for the native in-app camera, which a browser can't run. Each tap
 * on "Take photo or video" opens the phone's own camera (browser file input),
 * and every shot goes straight into the upload queue with the same links the
 * native camera gives it (job / work request / issue / task). The screen
 * stays open so a whole site can be documented, then Done goes back. Notes,
 * types and tags are added afterwards from the photo viewer.
 */
export function WebCaptureScreen({
  jobId,
  workRequestId,
  issueId,
  taskId,
  title,
  subtitle,
}: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const addJobPhotos = useAppStore((s) => s.addJobPhotos);
  const [added, setAdded] = useState<Added[]>([]);
  const [busy, setBusy] = useState(false);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  // `source` opens the browser's file input; it must run straight from the
  // tap (no await before it) or the browser blocks it.
  const add = (source: () => Promise<PickedJobMedia[]>) => {
    if (busy) return;
    const picking = source();
    setBusy(true);
    void (async () => {
      try {
        const items = await picking;
        if (items.length === 0) return;
        const ids = await addJobPhotos({
          jobId,
          workRequestId: workRequestId || undefined,
          issueId: issueId || undefined,
          taskId: taskId || undefined,
          items,
        });
        const stored = useAppStore.getState();
        setAdded((prev) => [
          ...prev,
          ...ids.map((id, i) => ({
            id,
            uri:
              stored.pendingPhotos.find((p) => p.id === id)?.localUri ??
              stored.jobPhotos.find((p) => p.id === id)?.url ??
              items[i]?.uri ??
              '',
            isVideo: items[i]?.isVideo ?? false,
          })),
        ]);
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <Pressable
          onPress={close}
          hitSlop={12}
          accessibilityLabel="Close"
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Feather name="x" size={24} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.body}>
        <Pressable
          style={({ pressed }) => [styles.captureButton, (pressed || busy) && styles.pressed]}
          onPress={() => add(captureJobMediaWeb)}
          disabled={busy}
        >
          <Feather name="camera" size={36} color={colors.textOnAccent} />
          <Text style={styles.captureText}>Take photo or video</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.libraryButton, (pressed || busy) && styles.pressed]}
          onPress={() => add(pickJobPhotos)}
          disabled={busy}
        >
          <Feather name="image" size={16} color={colors.primary} />
          <Text style={styles.libraryText}>Choose from library</Text>
        </Pressable>

        <Text style={styles.status}>
          {added.length === 0
            ? 'Each shot is saved right away and uploads in the background — even with no signal.'
            : `${added.length} added. They upload in the background — even with no signal.`}
        </Text>

        {added.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.thumbs}
          >
            {[...added].reverse().map((a) =>
              a.isVideo ? (
                <View key={a.id} style={[styles.thumb, styles.videoThumb]}>
                  <Feather name="video" size={20} color={colors.textSecondary} />
                </View>
              ) : (
                <Image
                  key={a.id}
                  source={{ uri: a.uri }}
                  style={styles.thumb}
                  contentFit="cover"
                />
              )
            )}
          </ScrollView>
        )}
      </View>

      <Pressable
        style={({ pressed }) => [styles.doneButton, pressed && styles.pressed]}
        onPress={close}
      >
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    headerText: {
      flex: 1,
      gap: 2,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 17,
    },
    subtitle: {
      color: colors.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    body: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      gap: spacing.lg,
      paddingHorizontal: spacing.xl,
    },
    captureButton: {
      width: 180,
      height: 180,
      borderRadius: 90,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    captureText: {
      color: colors.textOnAccent,
      fontFamily: fonts.semiBold,
      fontSize: 14,
      textAlign: 'center',
    },
    libraryButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.pill,
      paddingVertical: spacing.sm + 2,
      paddingHorizontal: spacing.lg,
    },
    libraryText: {
      color: colors.primary,
      fontFamily: fonts.semiBold,
      fontSize: 14,
    },
    status: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
      textAlign: 'center',
    },
    thumbs: {
      gap: spacing.sm,
      paddingHorizontal: spacing.sm,
    },
    thumb: {
      width: 64,
      height: 64,
      borderRadius: radii.md,
      backgroundColor: colors.surface,
    },
    videoThumb: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    doneButton: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.lg,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.pill,
      paddingVertical: spacing.lg,
      alignItems: 'center',
    },
    doneText: {
      color: colors.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.85,
    },
  })
);
