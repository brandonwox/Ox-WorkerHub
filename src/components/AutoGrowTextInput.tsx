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
 * drops below the box's current height) and turns into a feedback loop once
 * any slack is added on top (see utils/autoGrow).
 *
 * The style's own minHeight is still the floor.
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

  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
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
    <View style={styles.wrap}>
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
          style,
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
