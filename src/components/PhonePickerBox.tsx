import type { CSSProperties } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radii, spacing, themed } from '@/theme';

interface Props {
  label: string;
  type: 'date' | 'time';
  /** The browser input's own value: yyyy-MM-dd or HH:mm ('' = not set). */
  inputValue: string;
  /** What the box shows; '' shows the placeholder. */
  display: string;
  placeholder: string;
  /** The browser input's raw value after a pick ('' when cleared). */
  onPick: (raw: string) => void;
}

/**
 * Phone web app only (used by DateField.web / TimeField.web): the box looks
 * like the app's native date/time field, and an invisible browser
 * `<input type="date|time">` covers it, so a tap opens the phone's own
 * picker (the iOS wheel/calendar, Android's dialog) instead of a typed box.
 */
export function PhonePickerBox({
  label,
  type,
  inputValue,
  display,
  placeholder,
  onPick,
}: Props) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.input}>
        <Text style={display ? styles.valueText : styles.placeholderText}>
          {display || placeholder}
        </Text>
        <input
          type={type}
          value={inputValue}
          aria-label={label}
          onChange={(e) => onPick(e.currentTarget.value)}
          style={HIDDEN_INPUT}
        />
      </View>
    </View>
  );
}

// Covers the whole box, invisible. 16px keeps iOS from zooming on focus.
const HIDDEN_INPUT: CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: '100%',
  height: '100%',
  margin: 0,
  padding: 0,
  border: 0,
  opacity: 0,
  fontSize: 16,
  boxSizing: 'border-box',
  cursor: 'pointer',
  WebkitAppearance: 'none',
  appearance: 'none',
};

const styles = themed(() => StyleSheet.create({
  field: {
    gap: spacing.xs + 2,
  },
  label: {
    color: colors.textSecondary,
    fontFamily: fonts.medium,
    fontSize: 13,
  },
  input: {
    position: 'relative',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
  },
  valueText: {
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15,
  },
  placeholderText: {
    color: colors.textTertiary,
    fontFamily: fonts.regular,
    fontSize: 15,
  },
}));
