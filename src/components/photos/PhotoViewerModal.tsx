import { Feather } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { usesDesktopLayout } from '@/lib/layoutMode';
import {
  PhotoTagsMenu,
  usePhotoTagSuggestions,
} from '@/components/photos/PhotoTagsMenu';
import { DisplayPhoto } from '@/components/photos/useJobPhotos';
import { VideoPage } from '@/components/photos/VideoPage';
import { ZoomableImage } from '@/components/photos/ZoomableImage';
import { useAppStore, useCurrentWorker } from '@/store/useAppStore';
// The viewer draws over a black backdrop — pinned to the dark palette so its
// chrome stays light-on-dark in light mode too.
import { darkColors as colors, fonts, radii, spacing, themed } from '@/theme';
import { useKeyboardHeight } from '@/utils/useKeyboardHeight';

interface Props {
  /**
   * The photos being browsed, in display order. A snapshot taken when the
   * viewer opened — the viewer itself drops entries deleted since.
   */
  photos: DisplayPhoto[];
  /** Index to open on, or null when the viewer is closed. */
  initialIndex: number | null;
  onClose: () => void;
}

/** RN's Pressable state on web also carries `hovered` (react-native-web). */
type PressState = { pressed: boolean; hovered?: boolean };

/**
 * Full-screen photo browser: swipe between a job's photos (on web, big
 * left/right arrows and the arrow keys step through the same set — exactly
 * the list the opening section showed, filtered or not); each shows who took
 * it, when, its note, and its tags. The photographer can edit their note;
 * anyone can edit the tags; they (and Field Supers / the Operator) can delete.
 */
export function PhotoViewerModal({ photos, initialIndex, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const me = useCurrentWorker();
  const workers = useAppStore((s) => s.workers);
  const workRequests = useAppStore((s) => s.workRequests);
  const uploadedPhotos = useAppStore((s) => s.jobPhotos);
  const pendingPhotos = useAppStore((s) => s.pendingPhotos);
  const setJobPhotoNote = useAppStore((s) => s.setJobPhotoNote);
  const setJobPhotoTags = useAppStore((s) => s.setJobPhotoTags);
  const deleteJobPhoto = useAppStore((s) => s.deleteJobPhoto);
  const router = useRouter();

  const [index, setIndex] = useState(initialIndex ?? 0);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [tagsMenuOpen, setTagsMenuOpen] = useState(false);
  // Metadata bars; a single tap on the photo toggles them.
  const [detailsVisible, setDetailsVisible] = useState(true);
  // True while the current photo is pinch-zoomed in — locks the pager so a
  // drag pans the photo instead of swiping to the neighbour.
  const [photoZoomed, setPhotoZoomed] = useState(false);
  const listRef = useRef<FlatList<DisplayPhoto>>(null);
  // How far a swipe-down-to-dismiss has dragged the viewer (mobile only).
  const dismissTy = useSharedValue(0);
  // Lifts the (absolutely-positioned) bottom bar above the keyboard so the
  // note input stays visible while typing — KeyboardAvoidingView can't move
  // absolute children, which left the input hidden behind the keyboard.
  const keyboardHeight = useKeyboardHeight();

  // The photos prop was captured when the viewer opened; drop anything deleted
  // since (from in here or by a background refresh) so the pager never shows a
  // photo that no longer exists.
  const livePhotos = useMemo(() => {
    const alive = new Set<string>();
    for (const p of uploadedPhotos) alive.add(p.id);
    for (const p of pendingPhotos) alive.add(p.id);
    return photos.filter((p) => alive.has(p.id));
  }, [photos, uploadedPhotos, pendingPhotos]);

  // Re-sync when the viewer (re)opens on a different photo — the render-phase
  // "adjust state when props change" pattern (no effect, no extra frame).
  const [lastInitialIndex, setLastInitialIndex] = useState(initialIndex);
  if (initialIndex !== lastInitialIndex) {
    setLastInitialIndex(initialIndex);
    if (initialIndex != null) {
      setIndex(initialIndex);
      setConfirmingDelete(false);
      setDetailsVisible(true);
      setPhotoZoomed(false);
      setTagsMenuOpen(false);
    }
  }

  // Reset the swipe-down offset when the viewer (re)opens. Kept in an effect,
  // not the render-phase block above, because writing a shared value during
  // render trips Reanimated's strict-mode warning.
  useEffect(() => {
    if (initialIndex != null) dismissTy.value = 0;
  }, [initialIndex, dismissTy]);

  const livePhotosLengthRef = useRef(livePhotos.length);
  useEffect(() => {
    livePhotosLengthRef.current = livePhotos.length;
  }, [livePhotos.length]);
  // Web: the pager's initialScrollIndex doesn't reliably land in the browser
  // (the week ribbon's list opened on its first item on the installed iPhone
  // app), so scroll to the tapped photo explicitly once the viewer is up.
  useEffect(() => {
    if (Platform.OS !== 'web' || initialIndex == null) return;
    const go = () => {
      const last = livePhotosLengthRef.current - 1;
      if (last < 0) return;
      listRef.current?.scrollToOffset({
        offset: width * Math.min(initialIndex, last),
        animated: false,
      });
    };
    const frame = requestAnimationFrame(go);
    const soon = setTimeout(go, 150);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(soon);
    };
  }, [initialIndex, width]);

  // When the photo being viewed disappears, land on the nearest remaining
  // neighbour; close once nothing is left.
  useEffect(() => {
    if (initialIndex == null) return;
    if (livePhotos.length === 0) {
      onClose();
      return;
    }
    if (index > livePhotos.length - 1) {
      const next = livePhotos.length - 1;
      setIndex(next);
      listRef.current?.scrollToIndex({ index: next, animated: false });
    }
  }, [initialIndex, livePhotos.length, index, onClose]);

  const photo = livePhotos[index] as DisplayPhoto | undefined;
  const tagSuggestions = usePhotoTagSuggestions(photo?.jobId);

  // Step to a neighbouring photo — the web arrows and arrow keys. Clamped to
  // the set; the pager scrolls to match.
  const canGoPrev = index > 0;
  const canGoNext = index < livePhotos.length - 1;
  const goTo = (next: number) => {
    if (next < 0 || next > livePhotos.length - 1 || next === index) return;
    setIndex(next);
    setConfirmingDelete(false);
    listRef.current?.scrollToIndex({ index: next, animated: true });
  };

  // Web: left/right arrow keys step, Escape closes — unless a text input has
  // focus (the note or a tag being typed).
  const open = initialIndex != null;
  useEffect(() => {
    if (Platform.OS !== 'web' || !open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as { tagName?: string } | null;
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (typing) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goTo(index - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goTo(index + 1);
      } else if (e.key === 'Escape' && !tagsMenuOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // goTo closes over index/livePhotos; re-bind when either changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index, livePhotos.length, tagsMenuOpen, onClose]);

  const photographer = useMemo(
    () => workers.find((w) => w.id === photo?.workerId),
    [workers, photo]
  );
  const workRequest = useMemo(
    () =>
      photo?.workRequestId
        ? workRequests.find((c) => c.id === photo.workRequestId)
        : undefined,
    [workRequests, photo]
  );

  const isOwn = !!me && !!photo && photo.workerId === me.id;
  const canDelete =
    isOwn || me?.role === 'field_super' || me?.role === 'operator';

  const handleDelete = () => {
    if (!photo) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setConfirmingDelete(false);
    // livePhotos shrinks immediately; the effect above moves off the photo
    // (or closes the viewer when it was the last one).
    deleteJobPhoto(photo.id);
  };

  // Swipe down anywhere to dismiss — mobile only, and only while not zoomed
  // (a vertical drag on a zoomed photo pans it instead). Horizontal movement
  // fails the gesture so the pager keeps its swipe.
  const dismissGesture = Gesture.Pan()
    .enabled(Platform.OS !== 'web' && !photoZoomed)
    .maxPointers(1)
    .activeOffsetY(24)
    .failOffsetY(-24)
    .failOffsetX([-16, 16])
    .onUpdate((e) => {
      dismissTy.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > height * 0.22 || e.velocityY > 900) {
        runOnJS(onClose)();
      } else {
        dismissTy.value = withTiming(0, { duration: 160 });
      }
    });

  const dismissContentStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: dismissTy.value }] }),
    []
  );
  const dismissBackdropStyle = useAnimatedStyle(
    () => ({ opacity: 1 - Math.min(1, dismissTy.value / (height * 0.9)) }),
    [height]
  );

  if (initialIndex == null || livePhotos.length === 0) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      {/* RN Modals don't inherit the app root's gesture root — mount our own
          so pinch-to-zoom works inside the viewer. */}
      <GestureHandlerRootView style={styles.flex}>
        {/* Separate backdrop so a swipe-down drag can fade it out while the
            content translates with the finger. */}
        <Animated.View
          style={[styles.backdrop, dismissBackdropStyle]}
          pointerEvents="none"
        />
        <GestureDetector gesture={dismissGesture}>
          <Animated.View style={[styles.flex, dismissContentStyle]}>
            <View style={styles.flex}>
              <FlatList
                ref={listRef}
                data={livePhotos}
                keyExtractor={(p) => p.id}
                horizontal
                pagingEnabled
                scrollEnabled={!photoZoomed}
                showsHorizontalScrollIndicator={false}
                initialScrollIndex={Math.min(
                  initialIndex,
                  livePhotos.length - 1
                )}
                getItemLayout={(_, i) => ({
                  length: width,
                  offset: width * i,
                  index: i,
                })}
                onMomentumScrollEnd={(e) => {
                  const next = Math.round(
                    e.nativeEvent.contentOffset.x / width
                  );
                  if (next !== index) {
                    setIndex(next);
                    setConfirmingDelete(false);
                  }
                }}
                renderItem={({ item }) =>
                  item.isVideo ? (
                    <VideoPage uri={item.url} width={width} height={height} />
                  ) : (
                    // Explicit height: on web, list cells have no intrinsic height,
                    // so the image's percentage height collapses to 0 (black screen).
                    <View style={[styles.page, { width, height }]}>
                      <ZoomableImage
                        uri={item.url}
                        width={width}
                        height={height}
                        onZoomChange={setPhotoZoomed}
                        onSingleTap={() => setDetailsVisible((v) => !v)}
                      />
                    </View>
                  )
                }
              />

              {/* Web: always-visible left/right arrows (the phone swipes). */}
              {Platform.OS === 'web' && livePhotos.length > 1 && (
                <>
                  <Pressable
                    style={({ pressed, hovered }: PressState) => [
                      styles.arrow,
                      styles.arrowLeft,
                      (hovered || pressed) && canGoPrev && styles.arrowHover,
                      !canGoPrev && styles.arrowDisabled,
                    ]}
                    disabled={!canGoPrev}
                    onPress={() => goTo(index - 1)}
                    accessibilityRole="button"
                    accessibilityLabel="Previous photo"
                  >
                    <Feather name="chevron-left" size={30} color={colors.textPrimary} />
                  </Pressable>
                  <Pressable
                    style={({ pressed, hovered }: PressState) => [
                      styles.arrow,
                      styles.arrowRight,
                      (hovered || pressed) && canGoNext && styles.arrowHover,
                      !canGoNext && styles.arrowDisabled,
                    ]}
                    disabled={!canGoNext}
                    onPress={() => goTo(index + 1)}
                    accessibilityRole="button"
                    accessibilityLabel="Next photo"
                  >
                    <Feather name="chevron-right" size={30} color={colors.textPrimary} />
                  </Pressable>
                </>
              )}

              {/* Top bar: position + close. */}
              {detailsVisible && (
                <View style={styles.topBar}>
                  <Text style={styles.counter}>
                    {Math.min(index + 1, livePhotos.length)} /{' '}
                    {livePhotos.length}
                  </Text>
                  <Pressable
                    onPress={onClose}
                    hitSlop={10}
                    style={styles.closeButton}
                  >
                    <Feather name="x" size={22} color={colors.textPrimary} />
                  </Pressable>
                </View>
              )}

              {/* Bottom bar: metadata + note + actions. Rides up with the
                  keyboard so the note input stays visible while typing. */}
              {detailsVisible && photo && (
                <View
                  style={[
                    styles.bottomBar,
                    keyboardHeight > 0 && {
                      bottom: keyboardHeight,
                      paddingBottom: spacing.lg,
                    },
                  ]}
                >
                  <View style={styles.metaRow}>
                    <View style={styles.metaMain}>
                      <Text style={styles.metaName}>
                        {photographer?.name ?? 'Unknown'}
                      </Text>
                      <Text style={styles.metaTime}>
                        {format(
                          parseISO(photo.takenAt),
                          'MMM d, yyyy · h:mm a'
                        )}
                        {photo.pending
                          ? photo.pending === 'failed'
                            ? ' · upload waiting for signal'
                            : ' · uploading…'
                          : ''}
                      </Text>
                    </View>
                    {canDelete && (
                      <Pressable
                        style={[
                          styles.deleteButton,
                          confirmingDelete && styles.deleteConfirm,
                        ]}
                        onPress={handleDelete}
                      >
                        <Feather
                          name="trash-2"
                          size={14}
                          color={colors.danger}
                        />
                        <Text style={styles.deleteText}>
                          {confirmingDelete ? 'Tap again to delete' : 'Delete'}
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  {workRequest && (
                    <Pressable
                      style={styles.workRequestChip}
                      onPress={() => {
                        onClose();
                        router.push(`/work-request/${workRequest.id}`);
                      }}
                    >
                      <Feather
                        name="clipboard"
                        size={12}
                        color={colors.primary}
                      />
                      <Text style={styles.workRequestChipText} numberOfLines={1}>
                        {workRequest.title}
                      </Text>
                    </Pressable>
                  )}

                  {/* Custom tags — anyone may edit them. */}
                  <View style={styles.tagsRow}>
                    {(photo.tags ?? []).map((tag) => (
                      <View key={tag.toLowerCase()} style={styles.tagChip}>
                        <Text style={styles.tagChipText}>#{tag}</Text>
                      </View>
                    ))}
                    <Pressable
                      style={({ pressed }) => [
                        styles.tagEditButton,
                        pressed && styles.tagEditPressed,
                      ]}
                      onPress={() => setTagsMenuOpen(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Edit tags"
                    >
                      <Feather name="hash" size={12} color={colors.textSecondary} />
                      <Text style={styles.tagEditText}>
                        {(photo.tags ?? []).length > 0 ? 'Edit tags' : 'Add tags'}
                      </Text>
                    </Pressable>
                  </View>

                  {isOwn ? (
                    <NoteInput
                      key={photo.id}
                      note={photo.note}
                      onCommit={(text) => setJobPhotoNote(photo.id, text)}
                    />
                  ) : photo.note ? (
                    <Text style={styles.noteText}>{photo.note}</Text>
                  ) : null}
                </View>
              )}

              {photo && (
                <PhotoTagsMenu
                  visible={tagsMenuOpen}
                  title="Photo tags"
                  hint="Pick any that apply, or type a new one."
                  tags={photo.tags ?? []}
                  suggestions={tagSuggestions}
                  onChange={(tags) => setJobPhotoTags(photo.id, tags)}
                  onClose={() => setTagsMenuOpen(false)}
                />
              )}
            </View>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

// The note input grows with its content, one line at a time, up to 6 lines
// (it scrolls internally past that).
const NOTE_LINE_HEIGHT = 20;
const NOTE_PAD_V = spacing.sm;
const NOTE_MIN_HEIGHT = NOTE_LINE_HEIGHT + NOTE_PAD_V * 2;
const NOTE_MAX_HEIGHT = NOTE_LINE_HEIGHT * 6 + NOTE_PAD_V * 2;

/**
 * The photographer's editable caption; commits on blur/submit — and on unmount
 * (closing the viewer or swiping to the next photo re-keys this input before
 * onBlur can fire, which used to silently drop the draft).
 */
function NoteInput({
  note,
  onCommit,
}: {
  note: string | undefined;
  onCommit: (text: string) => void;
}) {
  const [text, setText] = useState(note ?? '');
  const [contentHeight, setContentHeight] = useState(0);
  const latest = useRef({ text, note, onCommit });
  latest.current = { text, note, onCommit };
  useEffect(
    () => () => {
      const { text: draft, note: saved, onCommit: commit } = latest.current;
      if (draft !== (saved ?? '')) commit(draft);
    },
    []
  );
  return (
    <TextInput
      style={[
        styles.noteInput,
        {
          height: Math.min(
            NOTE_MAX_HEIGHT,
            Math.max(NOTE_MIN_HEIGHT, contentHeight + NOTE_PAD_V * 2)
          ),
        },
      ]}
      value={text}
      onChangeText={setText}
      onBlur={() => onCommit(text)}
      onSubmitEditing={() => onCommit(text)}
      onContentSizeChange={(e) =>
        setContentHeight(e.nativeEvent.contentSize.height)
      }
      placeholder="Add a note to this photo…"
      placeholderTextColor={colors.textTertiary}
      returnKeyType="done"
      // Multiline so long notes wrap and grow the input; the checkmark key
      // still drops the keyboard instead of line-breaking.
      multiline
      submitBehavior="blurAndSubmit"
    />
  );
}

const styles = themed(() => StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
  },
  flex: {
    flex: 1,
  },
  page: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: usesDesktopLayout() ? spacing.lg : spacing.xxl + spacing.lg,
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  counter: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 13,
    backgroundColor: colors.overlay,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    overflow: 'hidden',
  },
  closeButton: {
    backgroundColor: colors.overlay,
    borderRadius: radii.pill,
    padding: spacing.sm,
  },
  // Web step arrows: big discs, vertically centred, over the photo.
  arrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -28,
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  arrowLeft: {
    left: spacing.lg,
  },
  arrowRight: {
    right: spacing.lg,
  },
  arrowHover: {
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderColor: 'rgba(255, 255, 255, 0.6)',
  },
  arrowDisabled: {
    opacity: 0.25,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  tagChip: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 3,
  },
  tagChipText: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  tagEditButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 2,
  },
  tagEditPressed: {
    backgroundColor: colors.surfaceLight,
  },
  tagEditText: {
    color: colors.textSecondary,
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    padding: spacing.lg,
    paddingBottom: usesDesktopLayout() ? spacing.lg : spacing.xl + spacing.md,
    gap: spacing.sm,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  metaMain: {
    flex: 1,
    gap: 1,
  },
  metaName: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 14,
  },
  metaTime: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.danger,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  deleteConfirm: {
    backgroundColor: colors.dangerDim,
  },
  deleteText: {
    color: colors.danger,
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  workRequestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    backgroundColor: colors.primaryDim,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  workRequestChipText: {
    color: colors.primary,
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  noteText: {
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  noteInput: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
}));
