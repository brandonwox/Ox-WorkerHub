import { Feather } from '@expo/vector-icons';
import {
  addDays,
  addWeeks,
  format,
  isSameWeek,
  parseISO,
  startOfWeek,
} from 'date-fns';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AccessDenied } from '@/components/desktop/AccessDenied';
import { useAppStore, useCurrentRole } from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';
import { ForemanHoursEntry } from '@/types';
import { formatHours, formatTime } from '@/utils/time';

interface ForemanRow {
  workerId: string;
  name: string;
  /** The crews this worker is foreman of ('' when none — e.g. a former foreman). */
  crewNames: string;
  /** Hours per weekday, Monday first. */
  byDay: number[];
  total: number;
  entries: ForemanHoursEntry[];
}

/**
 * Scheduler → Foreman Hours: what each crew foreman logged on the clock, a
 * week at a time — hours only, never pay (the foreman_hours database
 * function doesn't return it). Read-only: corrections stay with the Finance
 * Manager's Timesheets. Every current foreman is listed, at 0h when they
 * logged nothing, so a missing day stands out.
 */
export default function ForemanHoursScreen() {
  const role = useCurrentRole();
  const fetchForemanHours = useAppStore((s) => s.fetchForemanHours);
  const workers = useAppStore((s) => s.workers);
  const crews = useAppStore((s) => s.crews);
  const workRequests = useAppStore((s) => s.workRequests);

  const [weekStart, setWeekStart] = useState(() =>
    startOfWeek(new Date(), { weekStartsOn: 1 })
  );
  const [entries, setEntries] = useState<ForemanHoursEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  const from = format(weekStart, 'yyyy-MM-dd');
  const to = format(addDays(weekStart, 6), 'yyyy-MM-dd');
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );
  const isThisWeek = isSameWeek(weekStart, new Date(), { weekStartsOn: 1 });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await fetchForemanHours(from, to));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [fetchForemanHours, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Hours keep coming in as foremen clock out: refresh whenever the tab
  // comes back to the front.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const rows = useMemo<ForemanRow[]>(() => {
    const byWorker = new Map<string, ForemanHoursEntry[]>();
    // Every current foreman, even with nothing logged.
    for (const crew of crews) {
      if (crew.foremanId && !byWorker.has(crew.foremanId)) {
        byWorker.set(crew.foremanId, []);
      }
    }
    for (const entry of entries) {
      const list = byWorker.get(entry.workerId) ?? [];
      list.push(entry);
      byWorker.set(entry.workerId, list);
    }
    return Array.from(byWorker.entries())
      .map(([workerId, list]) => {
        const byDay = days.map((day) => {
          const key = format(day, 'yyyy-MM-dd');
          return list
            .filter((e) => e.date === key)
            .reduce((sum, e) => sum + e.totalHours, 0);
        });
        return {
          workerId,
          name: workers.find((w) => w.id === workerId)?.name ?? 'Unknown',
          crewNames: crews
            .filter((c) => c.foremanId === workerId && !c.isCalendar)
            .map((c) => c.name)
            .join(', '),
          byDay,
          total: byDay.reduce((a, b) => a + b, 0),
          entries: [...list].sort((a, b) => a.startTime.localeCompare(b.startTime)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [entries, crews, workers, days]);

  const weekTotal = rows.reduce((sum, r) => sum + r.total, 0);
  const loggedCount = rows.filter((r) => r.total > 0).length;

  const projectName = (e: ForemanHoursEntry) =>
    e.workRequestId
      ? workRequests.find((w) => w.id === e.workRequestId)?.title ?? 'Work request'
      : e.customProjectName ?? 'Custom project';

  const toggle = (id: string) =>
    setOpenIds((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (role !== 'scheduler') return <AccessDenied />;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Week picker */}
        <View style={styles.toolbar}>
          <View style={styles.weekNav}>
            <Pressable
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.navBtn,
                (pressed || hovered) && styles.navBtnHover,
              ]}
              onPress={() => setWeekStart((w) => addWeeks(w, -1))}
              accessibilityLabel="Previous week"
            >
              <Feather name="chevron-left" size={18} color={colors.textSecondary} />
            </Pressable>
            <Text style={styles.weekLabel}>
              {format(weekStart, 'MMM d')} – {format(addDays(weekStart, 6), 'MMM d, yyyy')}
            </Text>
            <Pressable
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.navBtn,
                (pressed || hovered) && styles.navBtnHover,
              ]}
              onPress={() => setWeekStart((w) => addWeeks(w, 1))}
              accessibilityLabel="Next week"
            >
              <Feather name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>
            {!isThisWeek && (
              <Pressable
                style={({ pressed }) => [styles.todayBtn, pressed && styles.pressed]}
                onPress={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}
              >
                <Text style={styles.todayText}>This week</Text>
              </Pressable>
            )}
          </View>
          <Pressable
            style={({ pressed }) => [styles.todayBtn, pressed && styles.pressed]}
            onPress={() => void load()}
            disabled={loading}
          >
            <Feather name="refresh-cw" size={13} color={colors.textSecondary} />
            <Text style={styles.todayText}>Refresh</Text>
          </Pressable>
        </View>

        <View style={styles.tallies}>
          <Tally label="Hours logged" value={formatHours(weekTotal)} />
          <Tally label="Foremen who logged" value={`${loggedCount} of ${rows.length}`} />
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Feather name="alert-triangle" size={15} color={colors.danger} />
            <Text style={styles.errorText}>Couldn&apos;t load hours: {error}</Text>
          </View>
        ) : null}

        {loading && entries.length === 0 ? (
          <ActivityIndicator color={colors.primary} style={styles.spinner} />
        ) : rows.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="clock" size={28} color={colors.textTertiary} />
            <Text style={styles.emptyTitle}>No foremen yet</Text>
            <Text style={styles.emptySubtitle}>
              Pick a foreman for a crew and their hours show up here.
            </Text>
          </View>
        ) : (
          <View style={styles.table}>
            {/* Day header */}
            <View style={[styles.tableRow, styles.headerRow]}>
              <Text style={[styles.nameCol, styles.headerText]}>Foreman</Text>
              {days.map((day) => (
                <Text key={day.toISOString()} style={[styles.dayCol, styles.headerText]}>
                  {format(day, 'EEE d')}
                </Text>
              ))}
              <Text style={[styles.totalCol, styles.headerText]}>Total</Text>
            </View>

            {rows.map((row) => {
              const open = openIds.has(row.workerId);
              return (
                <View key={row.workerId} style={styles.foremanBlock}>
                  <Pressable
                    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                      styles.tableRow,
                      (pressed || hovered) && styles.rowHover,
                    ]}
                    onPress={() => toggle(row.workerId)}
                    disabled={row.entries.length === 0}
                  >
                    <View style={styles.nameCol}>
                      <View style={styles.nameLine}>
                        <Feather
                          name={open ? 'chevron-down' : 'chevron-right'}
                          size={14}
                          color={
                            row.entries.length > 0 ? colors.textSecondary : 'transparent'
                          }
                        />
                        <Text style={styles.nameText} numberOfLines={1}>
                          {row.name}
                        </Text>
                      </View>
                      {row.crewNames ? (
                        <Text style={styles.crewText} numberOfLines={1}>
                          {row.crewNames}
                        </Text>
                      ) : null}
                    </View>
                    {row.byDay.map((hours, i) => (
                      <Text
                        key={i}
                        style={[styles.dayCol, hours > 0 ? styles.hoursText : styles.zeroText]}
                      >
                        {hours > 0 ? formatHours(hours) : '—'}
                      </Text>
                    ))}
                    <Text style={[styles.totalCol, styles.totalText]}>
                      {formatHours(row.total)}
                    </Text>
                  </Pressable>

                  {open &&
                    row.entries.map((e) => (
                      <View key={e.id} style={styles.entryRow}>
                        <Text style={styles.entryDay}>
                          {format(parseISO(e.date), 'EEE, MMM d')}
                        </Text>
                        <Text style={styles.entryProject} numberOfLines={1}>
                          {projectName(e)}
                        </Text>
                        <Text style={styles.entryTime}>
                          {formatTime(e.startTime)} – {formatTime(e.endTime)}
                        </Text>
                        <Text style={styles.entryHours}>{formatHours(e.totalHours)}</Text>
                      </View>
                    ))}
                </View>
              );
            })}
          </View>
        )}

        <Text style={styles.footnote}>
          Hours only — pay isn&apos;t shown here. Corrections are made in the
          Finance Manager&apos;s Timesheets.
        </Text>
      </ScrollView>
    </View>
  );
}

function Tally({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.tally}>
      <Text style={styles.tallyValue}>{value}</Text>
      <Text style={styles.tallyLabel}>{label}</Text>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    content: {
      padding: spacing.xl,
      gap: spacing.lg,
      maxWidth: 1100,
    },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.lg,
    },
    weekNav: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    navBtn: {
      padding: spacing.xs + 1,
      borderRadius: radii.sm,
    },
    navBtnHover: {
      backgroundColor: colors.surfaceLight,
    },
    weekLabel: {
      color: colors.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 18,
      minWidth: 200,
      textAlign: 'center',
    },
    todayBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border,
    },
    todayText: {
      color: colors.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.75,
    },
    tallies: {
      flexDirection: 'row',
      gap: spacing.md,
    },
    tally: {
      flex: 1,
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      paddingVertical: spacing.md,
      alignItems: 'center',
      gap: 2,
    },
    tallyValue: {
      color: colors.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 22,
    },
    tallyLabel: {
      color: colors.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 12,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.dangerDim,
      borderRadius: radii.md,
      padding: spacing.md,
    },
    errorText: {
      flex: 1,
      color: colors.danger,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    spinner: {
      marginTop: spacing.xxl,
    },
    table: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    tableRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    headerRow: {
      backgroundColor: colors.surfaceLight,
      paddingVertical: spacing.sm,
    },
    headerText: {
      color: colors.textSecondary,
      fontFamily: fonts.semiBold,
      fontSize: 12,
    },
    rowHover: {
      backgroundColor: colors.surfaceLight,
    },
    foremanBlock: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    nameCol: {
      flex: 1,
      minWidth: 160,
      gap: 2,
    },
    nameLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    nameText: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 14,
    },
    crewText: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 12,
      marginLeft: 18,
    },
    dayCol: {
      width: 72,
      textAlign: 'center',
    },
    totalCol: {
      width: 84,
      textAlign: 'right',
    },
    hoursText: {
      color: colors.textPrimary,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    zeroText: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 13,
    },
    totalText: {
      color: colors.textPrimary,
      fontFamily: fonts.bold,
      fontSize: 14,
    },
    entryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingLeft: spacing.lg + 18,
      paddingRight: spacing.lg,
      paddingVertical: spacing.xs + 2,
      backgroundColor: colors.background,
    },
    entryDay: {
      width: 110,
      color: colors.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 12,
    },
    entryProject: {
      flex: 1,
      color: colors.textPrimary,
      fontFamily: fonts.regular,
      fontSize: 13,
    },
    entryTime: {
      width: 160,
      color: colors.textSecondary,
      fontFamily: fonts.regular,
      fontSize: 12,
    },
    entryHours: {
      width: 64,
      textAlign: 'right',
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 13,
    },
    empty: {
      alignItems: 'center',
      paddingTop: spacing.xxl,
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
    footnote: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 12,
    },
  })
);
