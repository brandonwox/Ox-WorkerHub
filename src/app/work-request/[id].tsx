import { Feather } from '@expo/vector-icons';
import { format, parse, parseISO } from 'date-fns';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import {
  Animated,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usesDesktopLayout } from '@/lib/layoutMode';
import { AutoGrowTextInput } from '@/components/AutoGrowTextInput';
import { KEYBOARD_DONE_ID } from '@/components/KeyboardDoneBar';
import { DropdownPortal } from '@/components/desktop/DropdownPortal';
import { CollapsibleIssueList } from '@/components/issues/CollapsibleIssueList';
import { IssueCard } from '@/components/issues/IssueCard';
import { WorkRequestOfficeFields } from '@/components/mobile/WorkRequestOfficeFields';
import { FlashingPhotoField } from '@/components/photos/FlashingPhotoField';
import { JobPhotoGrid } from '@/components/photos/JobPhotoGrid';
import { PhotoViewerModal } from '@/components/photos/PhotoViewerModal';
import {
  DisplayPhoto,
  useWorkRequestPhotos,
} from '@/components/photos/useJobPhotos';
import {
  StatusChangeModal,
  statusNeedsNote,
} from '@/components/StatusChangeModal';
import { workRequestStatusColors } from '@/components/StatusPill';
import {
  useWorkRequestFiles,
  WorkRequestFileList,
} from '@/components/WorkRequestFileList';
import {
  CountEditModal,
  EditableCount,
} from '@/components/jobsite/CountEditModal';
import { pickJobPhotos } from '@/lib/photoCapture';
import { cameraJobParam } from '@/utils/photoLinks';
import {
  useAppStore,
  useCurrentRole,
  useCurrentWorker,
} from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';
import {
  Job,
  SELECTABLE_WORK_REQUEST_STATUSES,
  WorkRequestStatus,
  WorkRequestStatusLogEntry,
} from '@/types';
import {
  DELIVERY_ON_SITE_LABEL,
  formatCount,
  formatDelivered,
  isCountComplete,
  jobCounts,
} from '@/utils/jobCounts';
import { jobAllowsWindows } from '@/utils/jobScopes';
import { effectivePriority } from '@/utils/priorityRange';
import { formatJobWindow } from '@/utils/time';
import { workRequestPoLabel } from '@/utils/workRequestJobs';

// Animated's native driver doesn't exist in the browser.
const USE_NATIVE_DRIVER = Platform.OS !== 'web';
// Web: the sheet's scroll box must not rubber-band at its top, or a downward
// swipe there bounces the content instead of dragging the sheet down.
const WEB_NO_TOP_BOUNCE = (
  Platform.OS === 'web' ? { overscrollBehaviorY: 'none' } : {}
) as ViewStyle;

export default function JobDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const job = useAppStore((s) => s.workRequests.find((j) => j.id === id));
  // Parent job — carries the Window Flashing Material reference photo.
  const parentJob = useAppStore((s) =>
    s.jobs.find((parent) => parent.id === job?.jobId)
  );
  const allJobs = useAppStore((s) => s.jobs);
  const workers = useAppStore((s) => s.workers);
  const setWorkRequestStatus = useAppStore((s) => s.setWorkRequestStatus);
  const setWorkRequestTaskDone = useAppStore((s) => s.setWorkRequestTaskDone);
  const updateWorkRequestNotes = useAppStore((s) => s.updateWorkRequestNotes);
  const updateWorkRequest = useAppStore((s) => s.updateWorkRequest);
  const deleteWorkRequest = useAppStore((s) => s.deleteWorkRequest);
  const assignments = useAppStore((s) => s.assignments);
  const flash = useAppStore((s) => s.flash);
  const updateJob = useAppStore((s) => s.updateJob);
  const addJobPhotos = useAppStore((s) => s.addJobPhotos);
  const addJobIssue = useAppStore((s) => s.addJobIssue);
  const jobIssues = useAppStore((s) => s.jobIssues);
  const role = useCurrentRole();
  const photos = useWorkRequestPhotos(job?.id);
  const files = useWorkRequestFiles(job?.id);
  // This card's issues, newest first (right under the button that raised them).
  const issues = useMemo(
    () =>
      jobIssues
        .filter((issue) => issue.workRequestId === job?.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [jobIssues, job?.id]
  );
  // Issues whose task is gone (or that predate per-task issues) — rendered in
  // a fallback list at the bottom instead of silently disappearing.
  const orphanIssues = useMemo(
    () =>
      issues.filter(
        (issue) =>
          !issue.taskId ||
          !job?.tasks?.some((task) => task.id === issue.taskId)
      ),
    [issues, job?.tasks]
  );
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  // Address tap → the maps menu (open in an installed maps app, or copy).
  const [mapsOpen, setMapsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // Status picks that need a typed note (Untouched / False Start / Finished)
  // route through the StatusChangeModal before committing.
  const [pendingNoteStatus, setPendingNoteStatus] =
    useState<WorkRequestStatus | null>(null);
  // The ONE shared notes field (office + field). Local text while typing;
  // commits on blur. While the box is NOT focused, an edit that lands from
  // another role (web quick view, another phone) replaces the local text.
  const [notes, setNotes] = useState(job?.notes ?? '');
  const notesFocused = useRef(false);
  useEffect(() => {
    if (!notesFocused.current) setNotes(job?.notes ?? '');
  }, [job?.notes]);
  const [picking, setPicking] = useState(false);
  // The parent JOB's scope counts ("Window Count 0/100") — tapping one opens
  // the done-number popup for the roles that update progress. The work
  // request's own delivery count (Delivery scope) edits through the same
  // popup; its doneField routes the save to the card instead of the job.
  const [editingCount, setEditingCount] = useState<EditableCount | null>(null);
  const me = useCurrentWorker();
  const counts = jobCounts(parentJob);
  const deliveryCount: EditableCount | null =
    job?.scopes?.includes('Delivery') && job.deliveryCountTotal != null
      ? {
          doneField: 'deliveryCountDone',
          label: 'Delivery Count',
          done: job.deliveryCountDone ?? 0,
          total: job.deliveryCountTotal,
          hint: 'How many pieces have been delivered?',
        }
      : null;
  // The Scheduler's close-out, when set ("By Tim Baird · Nov 2, 2026").
  const resolverName = workers.find((w) => w.id === job?.resolvedById)?.name;
  const resolvedLine = job?.resolvedAt
    ? `${resolverName ? `By ${resolverName}` : 'By the scheduler'} · ${format(
        parseISO(job.resolvedAt),
        'MMM d, yyyy'
      )}`
    : '';
  const canEditCounts =
    role === 'installer' || role === 'field_super' || role === 'operator';
  const [viewer, setViewer] = useState<{
    photos: DisplayPhoto[];
    index: number;
  } | null>(null);
  const statusWrapRef = useRef<View>(null);
  const insets = useSafeAreaInsets();
  // Field Supers edit the office fields from the phone too (web quick view
  // parity): the pencil in the top row toggles the editor below the header.
  const canEditOffice = role === 'field_super';
  const [editMode, setEditMode] = useState(false);
  const [statusLogOpen, setStatusLogOpen] = useState(false);
  // Two-tap confirms for the destructive edit-mode actions.
  const [armed, setArmed] = useState<'reset' | 'delete' | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
    },
    []
  );
  // The day(s) this card sits on the calendar, sorted (empty = unscheduled).
  const scheduledDates = useMemo(
    () =>
      [
        ...new Set(
          assignments
            .filter((a) => a.workRequestId === job?.id)
            .map((a) => a.date)
        ),
      ].sort(),
    [assignments, job?.id]
  );
  // Swipe-down-to-close (phone layout — the app and the phone web app): the
  // sheet follows a downward drag that
  // starts while the content is scrolled to the top; past the threshold it
  // slides off and closes, otherwise it springs back. The x button stays. Off
  // in the desktop console, where a mouse drag means selecting text.
  const sheetY = useRef(new Animated.Value(0)).current;
  const scrollOffset = useRef(0);
  // While any popup opened FROM this sheet is up (the count wheel, the status
  // menu, the maps menu, the status-note popup, the photo viewer), the drag
  // must not arm: React Native routes a popup's touches through this
  // component's responder capture too, so a downward scroll on the count
  // wheel used to slide the whole sheet closed.
  const overlayOpenRef = useRef(false);
  const dismissPan = useRef(
    PanResponder.create({
      // Capture phase so the drag wins over the ScrollView's own bounce when
      // already at the top. Taps never trip the movement threshold.
      onMoveShouldSetPanResponderCapture: (_evt, g) =>
        !usesDesktopLayout() &&
        !overlayOpenRef.current &&
        scrollOffset.current <= 0 &&
        g.dy > 8 &&
        Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
      onPanResponderMove: (_evt, g) => {
        if (g.dy > 0) sheetY.setValue(g.dy);
      },
      onPanResponderRelease: (_evt, g) => {
        if (g.dy > 140 || g.vy > 0.9) {
          Animated.timing(sheetY, {
            toValue: 800,
            duration: 160,
            useNativeDriver: USE_NATIVE_DRIVER,
          }).start(() => router.back());
        } else {
          Animated.spring(sheetY, {
            toValue: 0,
            useNativeDriver: USE_NATIVE_DRIVER,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(sheetY, {
          toValue: 0,
          useNativeDriver: USE_NATIVE_DRIVER,
        }).start();
      },
    })
  ).current;
  // Web: always open at the top. On the phone web app the sheet could open
  // already scrolled to the bottom; reset once it has laid out, and again
  // after images and counts have settled.
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const toTop = () => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      scrollOffset.current = 0;
    };
    const frame = requestAnimationFrame(toTop);
    const settle = setTimeout(toTop, 300);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
    };
  }, [id]);
  overlayOpenRef.current =
    statusMenuOpen ||
    mapsOpen ||
    pendingNoteStatus != null ||
    editingCount != null ||
    viewer != null;
  // Installers must attach at least one photo to a task before checking it
  // off; office roles (and the dev switcher's other views) are not gated.
  const requireTaskPhotos = me?.role === 'installer';
  // Task whose "take a photo first" hint is showing (cleared after a moment).
  const [photoHintTaskId, setPhotoHintTaskId] = useState<string | null>(null);
  const photoHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (photoHintTimer.current) clearTimeout(photoHintTimer.current);
    },
    []
  );

  if (!job) {
    return (
      <View style={[styles.screen, styles.center]}>
        <Text style={styles.notFound}>Work Request not found.</Text>
      </View>
    );
  }

  const palette =
    workRequestStatusColors[job.status] ?? workRequestStatusColors.Undefined;
  const timeWindow = formatJobWindow(job.startTime, job.endTime);
  // The job's responsible Field Super (first-assigned still on the job) —
  // shown to every role here, installers included, with their phone number.
  const fieldSuper = workers.find(
    (w) => w.id === (parentJob?.fieldSuperIds ?? [])[0]
  );
  const fieldSuperLabel = fieldSuper
    ? fieldSuper.phone
      ? `${fieldSuper.name} · ${fieldSuper.phone}`
      : fieldSuper.name
    : 'No Field Super assigned';
  const callFieldSuper = () => {
    if (!fieldSuper?.phone) return;
    void Linking.openURL(`tel:${fieldSuper.phone.replace(/[^+\d]/g, '')}`);
  };

  const copyAddress = async () => {
    if (!job.address) return;
    await Clipboard.setStringAsync(job.address);
    setCopied(true);
    setTimeout(() => {
      setMapsOpen(false);
      setCopied(false);
    }, 700);
  };

  // Universal links — each opens the matching app when installed (no
  // canOpenURL scheme querying needed, which Expo Go can't do anyway).
  const openMapsApp = (app: 'apple' | 'google' | 'waze') => {
    const q = encodeURIComponent(job.address);
    const url =
      app === 'apple'
        ? `http://maps.apple.com/?q=${q}`
        : app === 'google'
          ? `https://www.google.com/maps/search/?api=1&query=${q}`
          : `https://waze.com/ul?q=${q}&navigate=yes`;
    void Linking.openURL(url);
    setMapsOpen(false);
  };

  const showPhotoHint = (taskId: string) => {
    setPhotoHintTaskId(taskId);
    if (photoHintTimer.current) clearTimeout(photoHintTimer.current);
    photoHintTimer.current = setTimeout(() => setPhotoHintTaskId(null), 4000);
  };

  const arm = (what: 'reset' | 'delete') => {
    setArmed(what);
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = setTimeout(() => setArmed(null), 4000);
  };

  // How the priority reads: "Now · Jul 11", "This week · Jul 11 – Jul 18",
  // or just the range for "Set dates" (the web quick view's rule).
  const cardPriority = effectivePriority(job);
  const priorityDisplay = !job.priority
    ? 'Not set'
    : cardPriority.range
      ? cardPriority.raw === 'Set dates' && !cardPriority.escalated
        ? cardPriority.range
        : `${cardPriority.label} · ${cardPriority.range}`
      : job.priority;

  // "On calendar": the scheduled day (or the run of days), as a tappable
  // link that jumps the viewer's calendar tab to that day and rings it.
  const fmtDay = (d: string) => format(parseISO(d), 'EEE, MMM d');
  const scheduledLabel =
    scheduledDates.length === 0
      ? null
      : scheduledDates.length === 1
        ? fmtDay(scheduledDates[0])
        : `${fmtDay(scheduledDates[0])} – ${fmtDay(
            scheduledDates[scheduledDates.length - 1]
          )}`;
  // Field Supers have a Calendar tab; the Scheduler's calendar IS their home
  // tab. Installers (agenda only) get the label without the link.
  const canViewCalendar =
    !usesDesktopLayout() && (role === 'field_super' || role === 'scheduler');
  const viewOnCalendar = () => {
    if (scheduledDates.length === 0) return;
    const today = format(new Date(), 'yyyy-MM-dd');
    const target =
      scheduledDates.find((d) => d >= today) ??
      scheduledDates[scheduledDates.length - 1];
    // Pop the detail stack first so the tabs are what's showing.
    if (router.canDismiss()) router.dismissAll();
    router.navigate({
      pathname: role === 'scheduler' ? '/' : '/calendar',
      // `hl` is a nonce so re-tapping the same date re-fires the highlight.
      params: { highlight: target, hl: Date.now().toString() },
    });
  };

  // The status history, newest first. A card whose current status predates
  // the log still shows one row synthesized from the last-change columns.
  const statusLogEntries: WorkRequestStatusLogEntry[] = (
    job.statusLog && job.statusLog.length > 0
      ? [...job.statusLog]
      : job.status !== 'Undefined' && job.statusChangedAt
        ? [
            {
              id: 'pre-log',
              status: job.status,
              note: job.statusNote,
              at: job.statusChangedAt,
              byId: job.statusChangedById,
            },
          ]
        : []
  ).reverse();
  const workerName = (wid?: string) =>
    (wid && workers.find((w) => w.id === wid)?.name) || 'Unknown';

  // Capture photos FOR one task: the in-app camera on native, the image picker
  // on web. Photos carry the task id (and the work request/job links as usual;
  // a standalone card's photos attach to the card alone).
  const takeTaskPhotos = async (taskId: string) => {
    if (!usesDesktopLayout()) {
      router.push({
        pathname: '/camera/[jobId]',
        params: { jobId: cameraJobParam(job.jobId), workRequestId: job.id, taskId },
      });
      return;
    }
    if (picking) return;
    setPicking(true);
    try {
      const items = await pickJobPhotos();
      if (items.length) {
        await addJobPhotos({
          jobId: job.jobId,
          workRequestId: job.id,
          taskId,
          items,
        });
      }
    } finally {
      setPicking(false);
    }
  };

  return (
    // The sheet: page behind stays visible (and undimmed) above the card.
    <View style={[styles.sheetRoot, { paddingTop: insets.top }]}>
      <Animated.View
        style={[styles.sheetCard, { transform: [{ translateY: sheetY }] }]}
        {...dismissPan.panHandlers}
      >
      {/* Keyboard insets (iOS): otherwise the open keyboard covers the bottom
          of the page and it can't be scrolled fully into view. */}
      <ScrollView
        ref={scrollRef}
        style={WEB_NO_TOP_BOUNCE}
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => {
          scrollOffset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
      >
        <View style={styles.topRow}>
          <View style={styles.topRowLeft}>
            <Pressable
              style={({ pressed }) => [pressed && styles.closePressed]}
              hitSlop={12}
              onPress={() => router.back()}
            >
              <Feather name="x" size={28} color={colors.textPrimary} />
            </Pressable>
            {/* Escape hatch out of a deep job → sub-job → work request
                trail: pop the whole detail stack back to the tabs. */}
            <Pressable
              style={({ pressed }) => [pressed && styles.closePressed]}
              hitSlop={12}
              onPress={() => {
                if (router.canDismiss()) router.dismissAll();
                else router.back();
              }}
              accessibilityLabel="Back to the main tabs"
            >
              <Feather name="home" size={22} color={colors.textPrimary} />
            </Pressable>
            {canEditOffice && (
              <Pressable
                style={({ pressed }) => [
                  styles.editButton,
                  editMode && styles.editButtonActive,
                  pressed && styles.closePressed,
                ]}
                hitSlop={8}
                onPress={() => {
                  setEditMode((on) => !on);
                  setArmed(null);
                }}
                accessibilityLabel={editMode ? 'Done editing' : 'Edit work request'}
              >
                <Feather
                  name={editMode ? 'check' : 'edit-2'}
                  size={16}
                  color={editMode ? colors.textOnAccent : colors.textPrimary}
                />
              </Pressable>
            )}
          </View>
          <View ref={statusWrapRef} style={styles.statusWrap}>
            <Pressable
              style={[styles.statusPill, { backgroundColor: palette.bg }]}
              onPress={() => setStatusMenuOpen((open) => !open)}
            >
              <Text style={[styles.statusPillText, { color: palette.fg }]}>
                {job.status}
              </Text>
              <Feather
                name={statusMenuOpen ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={palette.fg}
              />
            </Pressable>
            <DropdownPortal
              anchorRef={statusWrapRef}
              open={statusMenuOpen}
              onClose={() => setStatusMenuOpen(false)}
              align="right"
              minWidth={170}
            >
              <View style={styles.statusMenu}>
                {SELECTABLE_WORK_REQUEST_STATUSES.map((status) => {
                  const active = job.status === status;
                  return (
                    <Pressable
                      key={status}
                      style={({ pressed }) => [
                        styles.statusMenuItem,
                        pressed && styles.statusMenuItemPressed,
                      ]}
                      onPress={() => {
                        setStatusMenuOpen(false);
                        if (active) return;
                        if (statusNeedsNote(status)) {
                          setPendingNoteStatus(status);
                          return;
                        }
                        setWorkRequestStatus(job.id, status);
                      }}
                    >
                      <View
                        style={[
                          styles.statusDot,
                          { backgroundColor: workRequestStatusColors[status].fg },
                        ]}
                      />
                      <Text
                        style={[
                          styles.statusMenuText,
                          active && styles.statusMenuTextActive,
                        ]}
                      >
                        {status}
                      </Text>
                      {active && (
                        <Feather
                          name="check"
                          size={14}
                          color={colors.primary}
                        />
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </DropdownPortal>
          </View>
        </View>

        <View style={styles.header}>
          {parentJob && (
            <Pressable
              hitSlop={8}
              onPress={() =>
                router.push({
                  pathname: '/job-site/[id]',
                  params: { id: parentJob.id },
                })
              }
            >
              {/* The office identifies jobs by PO — show that, not the name. */}
              <Text style={styles.parentJobLink}>
                {workRequestPoLabel(job, allJobs) || parentJob.name}
              </Text>
            </Pressable>
          )}
          <Text style={styles.title}>{job.title}</Text>
        </View>

        {/* Edit mode (Field Supers): the office fields — the same editor the
            create sheet uses, autosaving straight to the card — then the
            status log, a reset to Undefined, and delete. */}
        {canEditOffice && editMode && (
          <View style={styles.editBlock}>
            <View style={styles.infoRow}>
              <View style={styles.infoIcon}>
                <Feather name="edit-2" size={18} color={colors.textSecondary} />
              </View>
              <View style={styles.infoText}>
                <Text style={styles.infoLabel}>Edit work request</Text>
                <Text style={styles.notesCaption}>
                  Changes save as you go. The linked job is fixed once a request
                  exists.
                </Text>
              </View>
            </View>
            <WorkRequestOfficeFields
              card={job}
              parentJob={parentJob}
              creating={false}
              onChange={(patch) => updateWorkRequest(job.id, patch)}
            />

            <View style={styles.editDivider} />

            {/* Status log — every field report on this card, newest first. */}
            <Pressable
              style={({ pressed }) => [styles.editActionRow, pressed && styles.countPressed]}
              onPress={() => setStatusLogOpen((o) => !o)}
            >
              <Feather name="list" size={18} color={colors.textSecondary} />
              <Text style={styles.editActionText}>Status log</Text>
              <Feather
                name={statusLogOpen ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={colors.textSecondary}
              />
            </Pressable>
            {statusLogOpen &&
              (statusLogEntries.length === 0 ? (
                <Text style={styles.statusLogEmpty}>No status changes yet.</Text>
              ) : (
                statusLogEntries.map((entry) => {
                  const entryPalette =
                    workRequestStatusColors[entry.status] ??
                    workRequestStatusColors.Undefined;
                  return (
                    <View key={entry.id} style={styles.statusLogRow}>
                      <View
                        style={[styles.statusDot, { backgroundColor: entryPalette.fg }]}
                      />
                      <View style={styles.statusLogBody}>
                        <Text style={styles.statusLogTitle}>
                          {entry.status === 'Undefined'
                            ? 'Reset to Undefined'
                            : entry.status}{' '}
                          <Text style={styles.statusLogMeta}>
                            · {workerName(entry.byId)} ·{' '}
                            {format(parseISO(entry.at), 'MMM d, h:mm a')}
                          </Text>
                        </Text>
                        {entry.note ? (
                          <Text style={styles.statusLogNote}>{entry.note}</Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              ))}

            {/* Reset to Undefined — the office clears a reported status so
                installers report it fresh. Logged like any other change. */}
            {job.status !== 'Undefined' && (
              <Pressable
                style={({ pressed }) => [
                  styles.editActionRow,
                  armed === 'reset' && styles.editActionRowArmed,
                  pressed && styles.countPressed,
                ]}
                onPress={() => {
                  if (armed === 'reset') {
                    setArmed(null);
                    setWorkRequestStatus(job.id, 'Undefined');
                    flash('Status reset — installers report it fresh from here.', 'success');
                  } else {
                    arm('reset');
                  }
                }}
              >
                <Feather
                  name="rotate-ccw"
                  size={18}
                  color={armed === 'reset' ? colors.textOnAccent : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.editActionText,
                    armed === 'reset' && styles.editActionTextArmed,
                  ]}
                >
                  {armed === 'reset'
                    ? 'Tap again to reset the status to Undefined'
                    : 'Reset status to Undefined'}
                </Text>
              </Pressable>
            )}

            {/* Delete — two-tap; the card and its calendar assignments go. */}
            <Pressable
              style={({ pressed }) => [
                styles.editActionRow,
                armed === 'delete' && styles.editActionRowDanger,
                pressed && styles.countPressed,
              ]}
              onPress={() => {
                if (armed === 'delete') {
                  setArmed(null);
                  const title = job.title;
                  deleteWorkRequest(job.id);
                  flash(`Work request "${title}" deleted`, 'success');
                  router.back();
                } else {
                  arm('delete');
                }
              }}
            >
              <Feather
                name="trash-2"
                size={18}
                color={armed === 'delete' ? colors.textOnAccent : colors.danger}
              />
              <Text
                style={[
                  styles.editActionText,
                  styles.editActionTextDanger,
                  armed === 'delete' && styles.editActionTextArmed,
                ]}
              >
                {armed === 'delete'
                  ? 'Tap again to delete this work request'
                  : 'Delete this work request…'}
              </Text>
            </Pressable>
          </View>
        )}

        <View style={styles.section}>
          {/* Tapping the address opens the maps menu (Apple/Google/Waze/copy). */}
          <Pressable
            style={({ pressed }) => [pressed && styles.countPressed]}
            disabled={!job.address}
            onPress={() => setMapsOpen(true)}
          >
            <InfoRow icon="map-pin" label="Address" value={job.address} />
          </Pressable>
          {/* The Field Super, phone on the same line — tap to call. */}
          {parentJob && (
            <Pressable
              style={({ pressed }) => [pressed && styles.countPressed]}
              disabled={!fieldSuper?.phone || usesDesktopLayout()}
              onPress={callFieldSuper}
            >
              <InfoRow icon="user" label="Field Super" value={fieldSuperLabel} />
            </Pressable>
          )}
          <InfoRow icon="flag" label="Priority" value={priorityDisplay} />
          {job.resolvedAt ? (
            <InfoRow icon="check-circle" label="Resolved" value={resolvedLine} />
          ) : null}
          <InfoRow
            icon="calendar"
            label="Date"
            value={format(
              parse(job.date, 'yyyy-MM-dd', new Date()),
              'EEEE, MMMM d, yyyy'
            )}
          />
          {/* The scheduled day(s). Field Supers / Schedulers tap through to
              their calendar with the day ringed. */}
          {scheduledLabel ? (
            <Pressable
              style={({ pressed }) => [pressed && styles.countPressed]}
              disabled={!canViewCalendar}
              onPress={viewOnCalendar}
            >
              <View style={styles.infoRow}>
                <View style={styles.infoIcon}>
                  <Feather name="check-circle" size={18} color={colors.success} />
                </View>
                <View style={styles.infoText}>
                  <Text style={styles.infoLabel}>On calendar</Text>
                  <Text style={styles.infoValue}>{scheduledLabel}</Text>
                  {canViewCalendar && (
                    <Text style={styles.viewCalendarLink}>View on calendar →</Text>
                  )}
                </View>
              </View>
            </Pressable>
          ) : (
            <InfoRow icon="clock" label="On calendar" value="Not scheduled yet" />
          )}
          {timeWindow ? (
            <InfoRow
              icon="clock"
              label={job.endTime ? 'Time Window' : 'Arrival Time'}
              value={timeWindow}
            />
          ) : null}
          {job.pickupRequired ? (
            <InfoRow
              icon="truck"
              label="Pickup Required"
              value={job.pickupLocation || 'Yes'}
            />
          ) : null}
          {/* Parent job's scope counts — installed and delivered, each
              tappable to update (installers and office roles); once every
              unit is delivered the count reads "All Windows are On Site".
              Others see them read-only. */}
          {counts.map((count) => (
            <Fragment key={count.doneField}>
              <CountInfoRow
                icon="hash"
                label={`${count.label} · installed`}
                value={formatCount(count)}
                editable={canEditCounts}
                onPress={() =>
                  setEditingCount({
                    doneField: count.doneField,
                    label: `${count.label} — installed`,
                    done: count.done,
                    total: count.total,
                    hint: 'How many are installed?',
                  })
                }
              />
              <CountInfoRow
                icon="truck"
                label={`${count.label} · delivered`}
                value={formatDelivered(count)}
                note={count.onSite ? count.onSiteLabel : undefined}
                editable={canEditCounts}
                onPress={() =>
                  setEditingCount({
                    doneField: count.deliveredField,
                    label: `${count.label} — delivered`,
                    done: count.delivered,
                    total: count.total,
                    hint: 'How many have been delivered to the site?',
                  })
                }
              />
            </Fragment>
          ))}
          {/* The card's OWN delivery count (Delivery scope) — same tap-to-
              update as the job counts, saved onto the work request. Reads
              "Delivery complete" once everything has arrived. */}
          {deliveryCount && (
            <CountInfoRow
              icon="box"
              label={deliveryCount.label}
              value={`${deliveryCount.done}/${deliveryCount.total}`}
              note={
                isCountComplete(deliveryCount.done, deliveryCount.total)
                  ? DELIVERY_ON_SITE_LABEL
                  : undefined
              }
              editable={canEditCounts}
              onPress={() => setEditingCount(deliveryCount)}
            />
          )}
        </View>

        <View style={styles.section}>
          {/* Hidden entirely for jobs whose scopes exclude window work. */}
          {jobAllowsWindows(parentJob) && (
            <View style={styles.flashingRow}>
              <View style={styles.flashingInfo}>
                <InfoRow
                  icon="layers"
                  label="Window Opening Flashing Material (site-wide)"
                  value={job.flashingMaterial ?? 'Not specified'}
                />
              </View>
              {/* The Field Super's reference photo of the material (tap to expand). */}
              <FlashingPhotoField job={parentJob} />
            </View>
          )}
          {job.materials ? (
            <InfoRow icon="package" label="Materials Needed" value={job.materials} />
          ) : null}
          {job.scopeOfWork ? (
            <InfoRow icon="clipboard" label="Scope of Work" value={job.scopeOfWork} />
          ) : null}
        </View>

        {/* The Field Super's task list: installers check each task off as it
            completes, and raise issues per task (nested under the task). */}
        {(job.tasks?.length ?? 0) > 0 && (
          <View style={styles.section}>
            <View style={styles.infoRow}>
              <View style={styles.infoIcon}>
                <Feather
                  name="check-square"
                  size={18}
                  color={colors.textSecondary}
                />
              </View>
              <View style={styles.infoText}>
                <Text style={styles.infoLabel}>Tasks</Text>
              </View>
            </View>
            {job.tasks!.map((task) => {
              const taskIssues = issues.filter((i) => i.taskId === task.id);
              // Photos taken for THIS task (uploaded + still-uploading).
              const taskPhotos = photos.filter((p) => p.taskId === task.id);
              return (
                <View key={task.id} style={styles.taskBlock}>
                  <View style={styles.taskRow}>
                    <Pressable
                      hitSlop={10}
                      onPress={() => {
                        // Installers can't check a task off without at least
                        // one photo taken for it (unchecking is always fine).
                        if (
                          !task.done &&
                          requireTaskPhotos &&
                          taskPhotos.length === 0
                        ) {
                          showPhotoHint(task.id);
                          return;
                        }
                        setWorkRequestTaskDone(job.id, task.id, !task.done);
                      }}
                    >
                      <Feather
                        name={task.done ? 'check-square' : 'square'}
                        size={22}
                        color={task.done ? colors.success : colors.textSecondary}
                      />
                    </Pressable>
                    <Text
                      style={[styles.taskText, task.done && styles.taskTextDone]}
                    >
                      {task.text}
                    </Text>
                    {/* Photos and issues work on standalone cards too (no
                        parent job: they attach to the card alone). */}
                    <Pressable
                      style={({ pressed }) => [
                        styles.taskCameraButton,
                        pressed && styles.closePressed,
                      ]}
                      hitSlop={6}
                      onPress={() => takeTaskPhotos(task.id)}
                    >
                      <Feather name="camera" size={12} color={colors.primary} />
                      {taskPhotos.length > 0 && (
                        <Text style={styles.taskCameraText}>
                          {taskPhotos.length}
                        </Text>
                      )}
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [
                        styles.taskIssueButton,
                        pressed && styles.closePressed,
                      ]}
                      hitSlop={6}
                      onPress={() =>
                        addJobIssue({
                          jobId: job.jobId,
                          workRequestId: job.id,
                          taskId: task.id,
                        })
                      }
                    >
                      <Feather name="plus" size={12} color={colors.warning} />
                      <Text style={styles.taskIssueText}>Issue</Text>
                    </Pressable>
                  </View>
                  {photoHintTaskId === task.id && (
                    <Text style={styles.taskPhotoHint}>
                      Take at least one photo of this task before checking it
                      off.
                    </Text>
                  )}
                  {/* The task's own photos/videos, right inside the task (they
                      also show in the Photos section below). */}
                  {taskPhotos.length > 0 && (
                    <View style={styles.taskPhotosRow}>
                      {taskPhotos.map((photo) => (
                        <Pressable
                          key={photo.id}
                          style={({ pressed }) => [
                            pressed && styles.closePressed,
                          ]}
                          onPress={() =>
                            setViewer({
                              photos: taskPhotos,
                              index: taskPhotos.findIndex(
                                (p) => p.id === photo.id
                              ),
                            })
                          }
                        >
                          {photo.isVideo ? (
                            <View
                              style={[
                                styles.taskPhotoThumb,
                                styles.taskVideoThumb,
                              ]}
                            >
                              <Feather
                                name="play-circle"
                                size={16}
                                color={colors.textPrimary}
                              />
                            </View>
                          ) : (
                            <Image
                              source={{ uri: photo.url }}
                              style={styles.taskPhotoThumb}
                              contentFit="cover"
                              transition={100}
                            />
                          )}
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {taskIssues.length > 0 && (
                    <View style={styles.taskIssues}>
                      {taskIssues.map((issue) => (
                        <IssueCard
                          key={issue.id}
                          issue={issue}
                          editable
                          onPhotoPress={(photo, all) =>
                            setViewer({
                              photos: all,
                              index: all.findIndex((p) => p.id === photo.id),
                            })
                          }
                        />
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Feather name="edit-3" size={18} color={colors.textSecondary} />
            </View>
            <View style={styles.infoText}>
              <Text style={styles.infoLabel}>Notes</Text>
              <Text style={styles.notesCaption}>
                Shared with the office and every crew on this work request.
              </Text>
            </View>
          </View>
          {/* Fits every line, plus two spare lines for easy editing. */}
          <AutoGrowTextInput
            style={styles.notesInput}
            value={notes}
            onChangeText={setNotes}
            onFocus={() => {
              notesFocused.current = true;
            }}
            onBlur={() => {
              notesFocused.current = false;
              if (notes.trim() !== (job.notes ?? '')) {
                updateWorkRequestNotes(job.id, notes);
              }
            }}
            placeholder="Add notes…"
            placeholderTextColor={colors.textTertiary}
            inputAccessoryViewID={KEYBOARD_DONE_ID}
          />
        </View>

        {/* Photos taken here land on the PARENT job's photo wall, each linked
            back to this work request. A standalone card (no parent job) keeps
            them on the card alone. */}
        <View style={styles.section}>
          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Feather name="image" size={18} color={colors.textSecondary} />
            </View>
            <View style={styles.infoText}>
              <Text style={styles.infoLabel}>Photos</Text>
            </View>
          </View>
          <View style={styles.photoButtonsRow}>
            {!usesDesktopLayout() && (
              <Pressable
                style={({ pressed }) => [
                  styles.cameraButton,
                  pressed && styles.cameraPressed,
                ]}
                onPress={() =>
                  router.push({
                    pathname: '/camera/[jobId]',
                    params: {
                      jobId: cameraJobParam(job.jobId),
                      workRequestId: job.id,
                    },
                  })
                }
              >
                <Feather name="camera" size={18} color={colors.textOnAccent} />
                <Text style={styles.cameraText}>Take Photos</Text>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [
                styles.uploadButton,
                pressed && styles.uploadPressed,
              ]}
              disabled={picking}
              onPress={async () => {
                if (picking) return;
                setPicking(true);
                try {
                  const items = await pickJobPhotos();
                  if (items.length) {
                    await addJobPhotos({
                      jobId: job.jobId,
                      workRequestId: job.id,
                      items,
                    });
                  }
                } finally {
                  setPicking(false);
                }
              }}
            >
              <Feather name="upload" size={18} color={colors.primary} />
              <Text style={styles.uploadText}>
                {picking ? 'Opening…' : 'Upload Images'}
              </Text>
            </Pressable>
          </View>
          {photos.length > 0 && (
            <JobPhotoGrid
              photos={photos}
              onPhotoPress={(photo, sorted) =>
                setViewer({
                  photos: sorted,
                  index: sorted.findIndex((p) => p.id === photo.id),
                })
              }
            />
          )}
        </View>

        {/* Files the office attached to the card (PDFs). Everyone can open
            them; office roles on the web app can attach more. Hidden from
            installers while there are none. */}
        {(files.length > 0 ||
          (Platform.OS === 'web' && role != null && role !== 'installer')) && (
          <View style={styles.section}>
            <View style={styles.infoRow}>
              <View style={styles.infoIcon}>
                <Feather name="paperclip" size={18} color={colors.textSecondary} />
              </View>
              <View style={styles.infoText}>
                <Text style={styles.infoLabel}>Files</Text>
              </View>
            </View>
            <WorkRequestFileList workRequest={job} />
          </View>
        )}

        {/* Issues that don't belong to a task anymore (raised before tasks
            were checkable, or their task was deleted). Hidden when empty. */}
        {orphanIssues.length > 0 && (
          <View style={styles.section}>
            <View style={styles.infoRow}>
              <View style={styles.infoIcon}>
                <Feather
                  name="alert-triangle"
                  size={18}
                  color={colors.textSecondary}
                />
              </View>
              <View style={styles.infoText}>
                <Text style={styles.infoLabel}>Issues</Text>
              </View>
            </View>
            <CollapsibleIssueList
              issues={orphanIssues}
              renderIssue={(issue) => (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  editable
                  onPhotoPress={(photo, all) =>
                    setViewer({
                      photos: all,
                      index: all.findIndex((p) => p.id === photo.id),
                    })
                  }
                />
              )}
            />
          </View>
        )}
      </ScrollView>

      {/* Maps menu: open the jobsite address in an installed maps app, or
          copy it. Waze/Apple Maps are native-only offerings; web keeps
          Google Maps + copy. */}
      <Modal
        visible={mapsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMapsOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setMapsOpen(false)}
          />
          <View style={styles.mapsCard}>
            <Text style={styles.mapsAddress}>{job.address}</Text>
            {Platform.OS === 'ios' && (
              <Pressable
                style={({ pressed }) => [
                  styles.mapsButton,
                  pressed && styles.countPressed,
                ]}
                onPress={() => openMapsApp('apple')}
              >
                <Feather name="map" size={15} color={colors.primary} />
                <Text style={styles.mapsButtonText}>Apple Maps</Text>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [
                styles.mapsButton,
                pressed && styles.countPressed,
              ]}
              onPress={() => openMapsApp('google')}
            >
              <Feather name="map-pin" size={15} color={colors.primary} />
              <Text style={styles.mapsButtonText}>Google Maps</Text>
            </Pressable>
            {!usesDesktopLayout() && (
              <Pressable
                style={({ pressed }) => [
                  styles.mapsButton,
                  pressed && styles.countPressed,
                ]}
                onPress={() => openMapsApp('waze')}
              >
                <Feather name="navigation" size={15} color={colors.primary} />
                <Text style={styles.mapsButtonText}>Waze</Text>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [
                styles.mapsButton,
                pressed && styles.countPressed,
              ]}
              onPress={copyAddress}
            >
              <Feather
                name={copied ? 'check' : 'copy'}
                size={15}
                color={colors.primary}
              />
              <Text style={styles.mapsButtonText}>
                {copied ? 'Copied' : 'Copy address'}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <PhotoViewerModal
        photos={viewer?.photos ?? []}
        initialIndex={viewer?.index ?? null}
        onClose={() => setViewer(null)}
      />

      <CountEditModal
        count={editingCount}
        onClose={() => setEditingCount(null)}
        onSave={(doneField, done) => {
          // The delivery count lives on the work request itself; every other
          // count writes back to the parent job's fields.
          if (doneField === 'deliveryCountDone') {
            updateWorkRequest(job.id, { deliveryCountDone: done });
          } else if (parentJob) {
            updateJob(parentJob.id, { [doneField]: done } as Partial<Job>);
          }
        }}
      />

      <StatusChangeModal
        status={pendingNoteStatus}
        workRequestTitle={job.title}
        windowsScope={(job.scopes ?? []).includes('Windows')}
        onConfirm={(note) => {
          if (pendingNoteStatus) {
            setWorkRequestStatus(job.id, pendingNoteStatus, note);
          }
          setPendingNoteStatus(null);
        }}
        onCancel={() => setPendingNoteStatus(null)}
      />
      </Animated.View>
    </View>
  );
}

function InfoRow({
  icon,
  label,
  value,
  note,
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  value: string;
  /** Green confirmation line under the value ("All Windows are On Site"). */
  note?: string;
}) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Feather name={icon} size={18} color={colors.textSecondary} />
      </View>
      <View style={styles.infoText}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{value}</Text>
        {note ? <Text style={styles.infoNote}>✓ {note}</Text> : null}
      </View>
    </View>
  );
}

/**
 * A count row — tappable (opens the number popup) for the roles that update
 * progress, plain for everyone else.
 */
function CountInfoRow({
  editable,
  onPress,
  ...row
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  value: string;
  note?: string;
  editable: boolean;
  onPress: () => void;
}) {
  if (!editable) return <InfoRow {...row} />;
  return (
    <Pressable
      style={({ pressed }) => [pressed && styles.countPressed]}
      onPress={onPress}
    >
      <InfoRow {...row} />
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  // Transparent backdrop — the page behind stays visible above the card,
  // undimmed. The safe-area top padding is applied inline.
  sheetRoot: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  sheetCard: {
    flex: 1,
    backgroundColor: colors.background,
    borderTopLeftRadius: usesDesktopLayout() ? 0 : 20,
    borderTopRightRadius: usesDesktopLayout() ? 0 : 20,
    overflow: 'hidden',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFound: {
    color: colors.textSecondary,
    fontFamily: fonts.medium,
    fontSize: 15,
  },
  content: {
    padding: spacing.lg,
    // No top padding — the X/status row sits right at the top of the sheet.
    paddingTop: spacing.xs,
    gap: spacing.xxl,
    paddingBottom: spacing.xxl,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: -spacing.sm,
    zIndex: 10,
  },
  topRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  closePressed: {
    opacity: 0.6,
  },
  editButton: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editButtonActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  editBlock: {
    gap: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  editDivider: {
    height: 1,
    backgroundColor: colors.border,
  },
  editActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  editActionRowArmed: {
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  editActionRowDanger: {
    backgroundColor: colors.danger,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  editActionText: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.medium,
    fontSize: 14,
  },
  editActionTextDanger: {
    color: colors.danger,
  },
  editActionTextArmed: {
    color: colors.textOnAccent,
    fontFamily: fonts.semiBold,
  },
  statusLogEmpty: {
    color: colors.textTertiary,
    fontFamily: fonts.regular,
    fontSize: 13,
  },
  statusLogRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingLeft: spacing.xs,
  },
  statusLogBody: {
    flex: 1,
    gap: 2,
  },
  statusLogTitle: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 13,
  },
  statusLogMeta: {
    color: colors.textTertiary,
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  statusLogNote: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 13,
  },
  viewCalendarLink: {
    color: colors.primary,
    fontFamily: fonts.semiBold,
    fontSize: 12,
    marginTop: 2,
  },
  header: {
    gap: 2,
  },
  parentJobLink: {
    color: colors.primary,
    fontFamily: fonts.medium,
    fontSize: 12,
  },
  title: {
    color: colors.textPrimary,
    fontFamily: fonts.medium,
    fontSize: 26,
  },
  taskBlock: {
    gap: spacing.sm,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  taskText: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15,
    marginTop: 1,
  },
  taskTextDone: {
    color: colors.textTertiary,
    textDecorationLine: 'line-through',
  },
  taskIssueButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.warning,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    marginTop: 1,
  },
  taskIssueText: {
    color: colors.warning,
    fontFamily: fonts.semiBold,
    fontSize: 11,
  },
  taskCameraButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    marginTop: 1,
  },
  taskCameraText: {
    color: colors.primary,
    fontFamily: fonts.semiBold,
    fontSize: 11,
  },
  taskPhotoHint: {
    marginLeft: spacing.xl + spacing.sm,
    color: colors.warning,
    fontFamily: fonts.medium,
    fontSize: 12,
  },
  taskPhotosRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginLeft: spacing.xl + spacing.sm,
  },
  taskPhotoThumb: {
    width: 44,
    height: 44,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceLight,
  },
  taskVideoThumb: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskIssues: {
    marginLeft: spacing.xl + spacing.sm,
    gap: spacing.sm,
  },
  statusWrap: {
    position: 'relative',
    zIndex: 10,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusPillText: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  statusMenu: {
    minWidth: 150,
    backgroundColor: colors.surfaceLight,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.xs,
    boxShadow: '0 4px 10px rgba(0, 0, 0, 0.35)',
  },
  statusMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  statusMenuItemPressed: {
    backgroundColor: colors.border,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  statusMenuText: {
    flex: 1,
    color: colors.textSecondary,
    fontFamily: fonts.medium,
    fontSize: 13,
  },
  statusMenuTextActive: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
  },
  section: {
    gap: spacing.lg,
  },
  infoRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  countPressed: {
    opacity: 0.7,
  },
  flashingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  flashingInfo: {
    flex: 1,
  },
  infoIcon: {
    width: 24,
    alignItems: 'center',
    marginTop: 1,
  },
  infoText: {
    flex: 1,
    gap: 2,
  },
  infoLabel: {
    color: colors.textTertiary,
    fontFamily: fonts.medium,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  infoNote: {
    color: colors.success,
    fontFamily: fonts.semiBold,
    fontSize: 13,
    marginTop: 2,
  },
  infoValue: {
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15,
  },
  notesCaption: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  modalOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  mapsCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  mapsAddress: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 15,
    textAlign: 'center',
  },
  mapsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingVertical: spacing.md - 2,
  },
  mapsButtonText: {
    color: colors.primary,
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  notesInput: {
    minHeight: 84,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  photoButtonsRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  cameraButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.pill,
    paddingVertical: spacing.md + 2,
  },
  cameraPressed: {
    opacity: 0.85,
  },
  cameraText: {
    color: colors.textOnAccent,
    fontFamily: fonts.semiBold,
    fontSize: 15,
  },
  uploadButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingVertical: spacing.md + 2,
  },
  uploadPressed: {
    backgroundColor: colors.primaryDim,
  },
  uploadText: {
    color: colors.primary,
    fontFamily: fonts.semiBold,
    fontSize: 15,
  },
}));
