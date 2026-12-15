import { Feather } from '@expo/vector-icons';
import { format, isToday } from 'date-fns';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddTimecardSheet } from '@/components/AddTimecardSheet';
import { ClockControls } from '@/components/ClockControls';
import { ClockEntrySheet, ClockEntryMode } from '@/components/ClockEntrySheet';
import { CrewStatusLine } from '@/components/mobile/CrewStatusLine';
import { WorkRequestCard } from '@/components/WorkRequestCard';
import { Toast } from '@/components/Toast';
import { WeekRibbon } from '@/components/WeekRibbon';
import {
  assignedDatesForInstaller,
  currentWorkerOf,
  workRequestsForInstallerOnDate,
  useAppStore,
  useIsForeman,
} from '@/store/useAppStore';
import { colors, fonts, spacing, themed } from '@/theme';
import { WorkRequest, TimesheetLog } from '@/types';
import { activeWorkRequests } from '@/utils/jobArchive';
import { formatHours } from '@/utils/time';

/**
 * The installer's day-by-day agenda: week ribbon, the selected day's crew
 * work requests, and — for crew foremen only — the clock in/out controls.
 * Rendered by the mobile home tab and (in a centered column) by the desktop
 * /installer-schedule page.
 */
export function InstallerAgenda() {
  const router = useRouter();
  const allWorkRequests = useAppStore((s) => s.workRequests);
  const jobs = useAppStore((s) => s.jobs);
  const crews = useAppStore((s) => s.crews);
  const dailyCrews = useAppStore((s) => s.dailyCrews);
  const assignments = useAppStore((s) => s.assignments);
  const currentUserId = useAppStore((s) => currentWorkerOf(s)?.id ?? '');
  const clockIn = useAppStore((s) => s.clockIn);
  const updateShiftProject = useAppStore((s) => s.updateShiftProject);
  const activeShift = useAppStore((s) => s.activeShift);
  const isForeman = useIsForeman();
  // Only foremen clock in. A shift already running stays visible so it can
  // still be clocked out (e.g. the worker stopped being a foreman mid-shift).
  const showClock = isForeman || !!activeShift;
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [selectMode, setSelectMode] = useState(false);
  const [editShift, setEditShift] = useState(false);
  const [entryMode, setEntryMode] = useState<ClockEntryMode>(null);
  const [addTimecardOpen, setAddTimecardOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Back to today when the app comes back to the front on a later day (an
  // installed app can sit in the background overnight): today is selected
  // again and the week ribbon is rebuilt around this week (its key).
  const todayRef = useRef(format(new Date(), 'yyyy-MM-dd'));
  const [ribbonKey, setRibbonKey] = useState(todayRef.current);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const now = format(new Date(), 'yyyy-MM-dd');
      if (now === todayRef.current) return;
      todayRef.current = now;
      setSelectedDate(new Date());
      setRibbonKey(now);
    });
    return () => sub.remove();
  }, []);

  // The agenda is driven by crew assignments (Step 2 resolution): on any date, a
  // Daily Crew the installer is in that day overrides their Permanent Crew.
  const markedDates = useMemo(
    () =>
      assignedDatesForInstaller(
        { crews, dailyCrews, assignments },
        currentUserId
      ),
    [crews, dailyCrews, assignments, currentUserId]
  );

  const dayWorkRequests = useMemo(
    () =>
      workRequestsForInstallerOnDate(
        {
          crews,
          dailyCrews,
          assignments,
          // Archived jobs' cards stay off the agenda.
          workRequests: activeWorkRequests(allWorkRequests, jobs),
        },
        currentUserId,
        format(selectedDate, 'yyyy-MM-dd')
      ).sort((a, b) => a.priorityOrder - b.priorityOrder),
    [
      crews,
      dailyCrews,
      assignments,
      allWorkRequests,
      jobs,
      currentUserId,
      selectedDate,
    ]
  );

  const handleWorkRequestPress = (workRequest: WorkRequest) => {
    if (editShift) {
      updateShiftProject({ workRequestId: workRequest.id });
      setEditShift(false);
    } else if (selectMode) {
      clockIn({ workRequestId: workRequest.id });
      setSelectMode(false);
    } else {
      router.push(`/work-request/${workRequest.id}`);
    }
  };

  const handleClockedOut = (log: TimesheetLog, projectName: string) => {
    setToast(`${formatHours(log.totalHours)} logged for ${projectName}`);
    // Hours are no longer pushed per clock-out — the Operator reviews them and
    // they're swept to QuickBooks Time every Monday morning.
  };

  const clearToast = useCallback(() => setToast(null), []);

  const dayLabel = isToday(selectedDate)
    ? 'Today'
    : format(selectedDate, 'EEEE, MMM d');

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <WeekRibbon
        key={ribbonKey}
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        markedDates={markedDates}
      />

      {selectMode || editShift ? (
        <Text style={[styles.dayLabel, styles.selectHint]}>
          {editShift ? 'Tap a job to switch project' : 'Tap a job to clock in'}
        </Text>
      ) : (
        <Text style={styles.dayLabel}>
          {dayLabel} · {dayWorkRequests.length}{' '}
          {dayWorkRequests.length === 1 ? 'work request' : 'work requests'}
        </Text>
      )}
      {/* Who I'm working with on the selected day (tap for the roster). */}
      {currentUserId ? (
        <CrewStatusLine
          installerId={currentUserId}
          date={format(selectedDate, 'yyyy-MM-dd')}
          dateLabel={dayLabel}
        />
      ) : null}

      <FlatList
        data={dayWorkRequests}
        keyExtractor={(workRequest) => workRequest.id}
        contentContainerStyle={[
          styles.listContent,
          !showClock && styles.listContentNoClock,
        ]}
        renderItem={({ item }) => (
          <WorkRequestCard
            workRequest={item}
            selectable={selectMode || editShift}
            active={activeShift?.workRequestId === item.id}
            onPress={() => handleWorkRequestPress(item)}
          />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="coffee" size={32} color={colors.textTertiary} />
            <Text style={styles.emptyTitle}>No jobs scheduled</Text>
            <Text style={styles.emptySubtitle}>
              Nothing on the board for this day.
            </Text>
          </View>
        }
      />

      <Toast message={toast} onDone={clearToast} />

      {showClock && (
        <>
          <ClockControls
            selectMode={selectMode}
            editShiftMode={editShift}
            onToggleSelectMode={() => setSelectMode((on) => !on)}
            onToggleEditShift={() => setEditShift((on) => !on)}
            onCustomPress={() => setEntryMode('custom')}
            onSearchPress={() => setEntryMode('search')}
            onAddTimecardPress={() => setAddTimecardOpen(true)}
            onClockedOut={handleClockedOut}
          />

          <ClockEntrySheet
            mode={entryMode}
            editing={editShift}
            onClose={() => {
              setEntryMode(null);
              setSelectMode(false);
              setEditShift(false);
            }}
          />

          <AddTimecardSheet
            visible={addTimecardOpen}
            onClose={() => setAddTimecardOpen(false)}
          />
        </>
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  dayLabel: {
    color: colors.textSecondary,
    fontFamily: fonts.semiBold,
    fontSize: 13,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  selectHint: {
    color: colors.primary,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    // Room for the floating clock controls.
    paddingBottom: 96,
    gap: spacing.md,
  },
  listContentNoClock: {
    paddingBottom: spacing.lg,
  },
  empty: {
    alignItems: 'center',
    paddingTop: spacing.xxl * 2,
    gap: spacing.sm,
  },
  emptyTitle: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 16,
  },
  emptySubtitle: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 13,
  },
}));
