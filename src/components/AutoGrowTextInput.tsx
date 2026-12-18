import { useCallback, useState } from 'react';
import {
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';

type Props = Omit<TextInputProps, 'multiline'> & {
  value: string;
  /** Blank lines kept below the last line of text, for easy editing. Default 2. */
  extraLines?: number;
};

/**
 * A multi-line TextInput whose box always fits ALL of its text plus
 * `extraLines` blank lines below it — growing as lines are added and shrinking
 * as they're removed.
 *
 * It measures an invisible copy of the text laid out at the same width and
 * typography, instead of the input's own `onContentSizeChange`: on web that
 * event reports the textarea's scrollHeight, which can only grow (it never
 * drops below the box's current height), and sizing the box from it plus any
 * slack grows it on every keystroke — the Pass 53 bug, where that loop hit
 * React's update limit and blanked the page.
 *
 * The style's own minHeight is still the floor. Layout keys in `style` (flex,
 * margins, width…) apply to the wrapper, so the field sits in a row exactly
 * like a plain TextInput would.
 */
export function AutoGrowTextInput({
  style,
  value,
  extraLines = 2,
  ...inputProps
}: Props) {
  const [textHeight, setTextHeight] = useState(0);
  const onMirrorLayout = useCallback(
    (e: LayoutChangeEvent) => setTextHeight(e.nativeEvent.layout.height),
    []
  );

  // How the field sits in ITS parent (flex: 1 in a row, margins, width…)
  // belongs on the wrapper; the input then fills the wrapper's width.
  const { outer, inner } = splitLayout(
    (StyleSheet.flatten(style) ?? {}) as TextStyle
  );
  const flat = inner;
  const num = (...vals: unknown[]): number => {
    for (const v of vals) if (typeof v === 'number') return v;
    return 0;
  };
  const fontSize = num(flat.fontSize) || 14;
  const lineHeight = num(flat.lineHeight) || Math.round(fontSize * 1.4);
  const padTop = num(flat.paddingTop, flat.paddingVertical, flat.padding);
  const padBottom = num(flat.paddingBottom, flat.paddingVertical, flat.padding);
  const padLeft = num(flat.paddingLeft, flat.paddingHorizontal, flat.padding);
  const padRight = num(flat.paddingRight, flat.paddingHorizontal, flat.padding);
  const borderTop = num(flat.borderTopWidth, flat.borderWidth);
  const borderBottom = num(flat.borderBottomWidth, flat.borderWidth);
  const borderLeft = num(flat.borderLeftWidth, flat.borderWidth);
  const borderRight = num(flat.borderRightWidth, flat.borderWidth);
  const minHeight = num(flat.minHeight);

  const height =
    textHeight > 0
      ? Math.max(
          minHeight,
          textHeight +
            extraLines * lineHeight +
            padTop +
            padBottom +
            borderTop +
            borderBottom
        )
      : undefined;

  return (
    <View style={[styles.wrap, outer]}>
      {/* The measuring copy: same width, padding and type as the input's text
          area, invisible and untouchable. The zero-width space keeps a
          trailing empty line (text ending in Enter) counted. */}
      <View
        style={styles.mirrorWrap}
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        aria-hidden
      >
        <Text
          onLayout={onMirrorLayout}
          style={{
            paddingLeft: padLeft + borderLeft,
            paddingRight: padRight + borderRight,
            fontFamily: flat.fontFamily,
            fontSize,
            fontWeight: flat.fontWeight,
            letterSpacing: flat.letterSpacing,
            lineHeight,
          }}
        >
          {`${value}​`}
        </Text>
      </View>
      <TextInput
        {...inputProps}
        value={value}
        multiline
        style={[
          inner,
          // Same line height as the copy, so the measurement matches. (iOS
          // misplaces the first line of a multi-line input that sets one; the
          // spare lines absorb the small difference there.)
          Platform.OS === 'web' && { lineHeight },
          { textAlignVertical: 'top' },
          height != null && { height },
        ]}
      />
    </View>
  );
}

/** Style keys that place the field in its parent rather than style the box. */
const LAYOUT_KEYS = new Set<string>([
  'flex',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'alignSelf',
  'width',
  'minWidth',
  'maxWidth',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginHorizontal',
  'marginVertical',
  'marginStart',
  'marginEnd',
  'position',
  'top',
  'bottom',
  'left',
  'right',
  'zIndex',
]);

function splitLayout(style: TextStyle): { outer: ViewStyle; inner: TextStyle } {
  const outer: Record<string, unknown> = {};
  const inner: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(style)) {
    (LAYOUT_KEYS.has(key) ? outer : inner)[key] = val;
  }
  return { outer: outer as ViewStyle, inner: inner as TextStyle };
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
    overflow: 'hidden',
  },
  mirrorWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    opacity: 0,
  },
});
