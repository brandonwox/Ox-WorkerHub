import { format, isValid, parse } from 'date-fns';

import { FormInput } from '@/components/FormInput';
import { PhonePickerBox } from '@/components/PhonePickerBox';
import { usesDesktopLayout } from '@/lib/layoutMode';
import { parseTimeInput } from '@/utils/time';

interface Props {
  label: string;
  /** Display text, e.g. "7:30 AM". Empty = not set yet. */
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
}

/**
 * Web {@link TimeField}. On a phone (the installed web app) a tap opens the
 * phone's own time picker and hands back "h:mm a" text, like the native
 * field; in the desktop console the time stays typed ("7:30 AM" / "15:45").
 * Callers still validate with parseTimeInput on save.
 */
export function TimeField({ label, value, onChangeText, placeholder }: Props) {
  if (!usesDesktopLayout()) {
    const picked = value
      ? parseTimeInput(value, format(new Date(), 'yyyy-MM-dd'))
      : null;
    return (
      <PhonePickerBox
        label={label}
        type="time"
        inputValue={picked ? format(picked, 'HH:mm') : ''}
        display={value}
        placeholder={placeholder || 'Pick a time'}
        onPick={(raw) => {
          if (!raw) {
            onChangeText('');
            return;
          }
          const time = parse(raw, 'HH:mm', new Date());
          if (isValid(time)) onChangeText(format(time, 'h:mm a'));
        }}
      />
    );
  }
  return (
    <FormInput
      label={label}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      autoCapitalize="characters"
    />
  );
}
