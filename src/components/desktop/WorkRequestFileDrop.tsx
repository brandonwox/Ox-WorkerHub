import { Feather } from '@expo/vector-icons';
import { ReactNode, useEffect, useRef, useState } from 'react';
import {
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';

import { attachFilesToWorkRequest } from '@/lib/workRequestFiles';
import { useAppStore, useCurrentRole } from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';
import { WorkRequest } from '@/types';
import { withAlpha } from '@/utils/crewColors';

/** Whether a drag carries files from the computer (not text or a link). */
function dragHasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

/*
 * While any drop zone is on screen, a file dropped just BESIDE one must not
 * make the browser open it in place of the app (its default). One shared
 * window guard, added with the first zone and removed with the last.
 */
let guardUsers = 0;
const blockStrayFileDrop = (e: DragEvent) => {
  if (dragHasFiles(e)) e.preventDefault();
};
function addStrayDropGuard() {
  if (guardUsers++ === 0) {
    window.addEventListener('dragover', blockStrayFileDrop);
    window.addEventListener('drop', blockStrayFileDrop);
  }
}
function removeStrayDropGuard() {
  if (--guardUsers === 0) {
    window.removeEventListener('dragover', blockStrayFileDrop);
    window.removeEventListener('drop', blockStrayFileDrop);
  }
}

/**
 * Console (web) drop target for a work request: drag image, video or PDF
 * files from the computer over it and it highlights ("Drop to attach…");
 * drop them and they attach to the card (lib/workRequestFiles — images and
 * videos to its Photos, PDFs to its Files). Wraps a list row or the whole
 * open work request.
 *
 * Office roles only (installers can't add files — RLS matches); inert on
 * native and when `workRequest` is unset (the create draft).
 */
export function WorkRequestFileDrop({
  workRequest,
  style,
  children,
}: {
  workRequest: WorkRequest | undefined;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const role = useCurrentRole();
  const flash = useAppStore((s) => s.flash);
  const isOnline = useAppStore((s) => s.isOnline);
  const hostRef = useRef<View>(null);
  const [over, setOver] = useState(false);
  // The latest card/online state for the (once-bound) DOM listeners.
  const latest = useRef({ workRequest, isOnline });
  latest.current = { workRequest, isOnline };

  const enabled =
    Platform.OS === 'web' &&
    !!workRequest &&
    role != null &&
    role !== 'installer';

  useEffect(() => {
    if (!enabled) return;
    const node = hostRef.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    // enter/leave fire for every child crossed; count to know when the drag
    // has really left the zone.
    let depth = 0;
    const onEnter = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setOver(true);
    };
    const onOver = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      // The innermost zone wins (a row inside a page that is also a zone).
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      setOver(false);
      const card = latest.current.workRequest;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!card || files.length === 0) return;
      if (!latest.current.isOnline) {
        flash('Attaching files needs a connection — try again once online', 'warning');
        return;
      }
      void attachFilesToWorkRequest(card, files);
    };
    node.addEventListener('dragenter', onEnter);
    node.addEventListener('dragover', onOver);
    node.addEventListener('dragleave', onLeave);
    node.addEventListener('drop', onDrop);
    addStrayDropGuard();
    return () => {
      node.removeEventListener('dragenter', onEnter);
      node.removeEventListener('dragover', onOver);
      node.removeEventListener('dragleave', onLeave);
      node.removeEventListener('drop', onDrop);
      removeStrayDropGuard();
    };
  }, [enabled, flash]);

  return (
    <View ref={hostRef} style={style}>
      {children}
      {enabled && over && (
        <View style={styles.overlay} pointerEvents="none">
          <View style={styles.badge}>
            <Feather name="paperclip" size={15} color={colors.primary} />
            <Text style={styles.badgeText} numberOfLines={1}>
              Drop to attach to “{workRequest?.title}”
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: colors.primary,
      borderRadius: radii.lg,
      backgroundColor: withAlpha(colors.primary, 0.08),
      zIndex: 10,
    },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      maxWidth: '90%',
      backgroundColor: colors.surface,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.primary,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    badgeText: {
      color: colors.primary,
      fontFamily: fonts.semiBold,
      fontSize: 13,
    },
  })
);
