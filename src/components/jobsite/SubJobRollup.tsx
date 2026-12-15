import { Feather } from '@expo/vector-icons';
import { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';

import { useAppStore } from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';
import { Job } from '@/types';

/**
 * Sub-job rollup for a MASTER job's Work Requests / Issues / Documents
 * sections: with the "Include sub-jobs" toggle on (the default, remembered
 * per device), each section also lists the items of the job's active
 * sub-jobs, every one tagged with its sub-job's name. Jobs that aren't masters
 * (plain jobs, sub-jobs themselves, masters with no active sub-jobs) never
 * show the toggle and only list their own items.
 */
export interface SubJobRollup {
  /** The job is a master with at least one active sub-job — the toggle shows. */
  available: boolean;
  /** Sub-job items are rolled in right now (available AND the toggle is on). */
  include: boolean;
  setInclude: (include: boolean) => void;
  /**
   * Narrow a store list to what the section shows: the job's own items, plus
   * its sub-jobs' items while included. `subJobCount` counts the items that
   * come only from sub-jobs (whether or not they're shown) for the toggle's
   * badge. Input order is kept.
   */
  pick: <T>(
    items: readonly T[],
    jobIdsOf: (item: T) => string[]
  ) => { items: T[]; subJobCount: number };
  /**
   * The sub-job tag for an item linked to `jobIds` — the sub-job name(s)
   * ("Lot 159", or "Lot 2, Lot 5" for a multi-linked work request). Undefined
   * for the master's own items and whenever sub-jobs aren't rolled in.
   */
  tagFor: (jobIds: string[]) => string | undefined;
}

export function useSubJobRollup(job: Job | null | undefined): SubJobRollup {
  const jobs = useAppStore((s) => s.jobs);
  const preference = useAppStore((s) => s.includeSubJobItems);
  const setInclude = useAppStore((s) => s.setIncludeSubJobItems);
  const jobId = job?.id;
  const isMaster = !!job?.hasSubJobs && !job.parentJobId;

  return useMemo(() => {
    // Active sub-jobs only — archived ones leave every active surface.
    const subNames = new Map<string, string>();
    if (jobId && isMaster) {
      for (const j of jobs) {
        if (j.parentJobId === jobId && !j.archivedAt) subNames.set(j.id, j.name);
      }
    }
    const available = subNames.size > 0;
    const include = available && preference;

    function pick<T>(items: readonly T[], jobIdsOf: (item: T) => string[]) {
      const shown: T[] = [];
      let subJobCount = 0;
      if (!jobId) return { items: shown, subJobCount };
      for (const item of items) {
        const ids = jobIdsOf(item);
        if (ids.includes(jobId)) {
          shown.push(item);
        } else if (ids.some((id) => subNames.has(id))) {
          subJobCount += 1;
          if (include) shown.push(item);
        }
      }
      return { items: shown, subJobCount };
    }

    const tagFor = (ids: string[]): string | undefined => {
      if (!include || !jobId || ids.includes(jobId)) return undefined;
      const names = ids
        .map((id) => subNames.get(id))
        .filter((name): name is string => !!name);
      return names.length > 0 ? names.join(', ') : undefined;
    };

    return { available, include, setInclude, pick, tagFor };
  }, [jobs, jobId, isMaster, preference, setInclude]);
}

/**
 * The "Include sub-jobs" switch pill shown under a master job section's
 * header. `count` is how many of the section's items come from sub-jobs
 * (shown as a badge so it's clear what flipping it off hides). Renders
 * nothing when the job has no sub-jobs to roll in.
 */
export function SubJobRollupToggle({
  rollup,
  count,
}: {
  rollup: SubJobRollup;
  count: number;
}) {
  const on = rollup.include;
  const knob = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(knob, {
      toValue: on ? 1 : 0,
      duration: 160,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [on, knob]);

  if (!rollup.available) return null;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.toggle,
        on && styles.toggleOn,
        pressed && styles.pressed,
      ]}
      onPress={() => rollup.setInclude(!on)}
      hitSlop={4}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Include sub-jobs"
    >
      <Feather
        name="git-branch"
        size={12}
        color={on ? colors.warning : colors.textTertiary}
      />
      <Text style={[styles.toggleText, on && styles.toggleTextOn]}>
        Include sub-jobs
      </Text>
      {count > 0 && (
        <View style={[styles.badge, on && styles.badgeOn]}>
          <Text style={[styles.badgeText, on && styles.badgeTextOn]}>
            {count}
          </Text>
        </View>
      )}
      <View style={[styles.track, on && styles.trackOn]}>
        <Animated.View
          style={[
            styles.knob,
            {
              transform: [
                {
                  translateX: knob.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, KNOB_TRAVEL],
                  }),
                },
              ],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

/** Small orange "⑂ Lot 159" tag marking an item that belongs to a sub-job. */
export function SubJobTag({
  label,
  style,
}: {
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.tag, style]}>
      <Feather name="git-branch" size={10} color={colors.warning} />
      <Text style={styles.tagText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const TRACK_WIDTH = 28;
const KNOB_SIZE = 12;
const TRACK_PAD = 2;
const KNOB_TRAVEL = TRACK_WIDTH - KNOB_SIZE - TRACK_PAD * 2;

const styles = themed(() =>
  StyleSheet.create({
    toggle: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: spacing.sm,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingLeft: spacing.md,
      paddingRight: spacing.xs + 2,
      paddingVertical: spacing.xs + 1,
    },
    toggleOn: {
      backgroundColor: colors.warningDim,
      borderColor: colors.warningDim,
    },
    toggleText: {
      color: colors.textSecondary,
      fontFamily: fonts.semiBold,
      fontSize: 12,
    },
    toggleTextOn: {
      color: colors.textPrimary,
    },
    badge: {
      minWidth: 18,
      height: 16,
      borderRadius: 8,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceLight,
    },
    badgeOn: {
      backgroundColor: colors.warning,
    },
    badgeText: {
      color: colors.textSecondary,
      fontFamily: fonts.bold,
      fontSize: 10,
    },
    badgeTextOn: {
      color: colors.textOnAccent,
    },
    track: {
      width: TRACK_WIDTH,
      height: KNOB_SIZE + TRACK_PAD * 2,
      borderRadius: radii.pill,
      padding: TRACK_PAD,
      backgroundColor: colors.textTertiary,
    },
    trackOn: {
      backgroundColor: colors.warning,
    },
    knob: {
      width: KNOB_SIZE,
      height: KNOB_SIZE,
      borderRadius: KNOB_SIZE / 2,
      backgroundColor: colors.textOnAccent,
    },
    pressed: {
      opacity: 0.8,
    },
    tag: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      flexShrink: 1,
      maxWidth: '100%',
      gap: 3,
      borderRadius: radii.pill,
      backgroundColor: colors.warningDim,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    tagText: {
      flexShrink: 1,
      color: colors.warning,
      fontFamily: fonts.semiBold,
      fontSize: 10,
    },
  })
);
