import { format, isValid, parseISO } from 'date-fns';
import { useEffect, useState } from 'react';

import { FormInput } from '@/components/FormInput';
import { PhonePickerBox } from '@/components/PhonePickerBox';
import { usesDesktopLayout } from '@/lib/layoutMode';

interface Props {
  label: string;
  /** yyyy-MM-dd, or '' when not set. */
  value: string;
  /** Receives the typed day as yyyy-MM-dd once it parses. */
  onChange: (ymd: string) => void;
  placeholder?: string;
}

/**
 * Web {@link DateField}. On a phone (the installed web app) a tap opens the
 * phone's own date picker; in the desktop console the day is typed.
 */
export function DateField(props: Props) {
  return usesDesktopLayout() ? (
    <TypedDateField {...props} />
  ) : (
    <PickedDateField {...props} />
  );
}

/** Phone web: the browser's date input behind the native-looking box. */
function PickedDateField({ label, value, onChange, placeholder }: Props) {
  const day = value ? parseISO(value) : null;
  const valid = day != null && isValid(day);
  return (
    <PhonePickerBox
      label={label}
      type="date"
      inputValue={valid ? value : ''}
      display={valid ? format(day, 'EEE, MMM d, yyyy') : ''}
      placeholder={placeholder || 'Pick a date'}
      onPick={(raw) => {
        if (!raw) {
          if (value) onChange('');
          return;
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && raw !== value) onChange(raw);
      }}
    />
  );
}

/**
 * Desktop console: the day is typed as yyyy-MM-dd and committed on blur once
 * it parses to a real date (anything else is left in the box to fix).
 */
function TypedDateField({ label, value, onChange, placeholder }: Props) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);

  const commit = () => {
    const t = text.trim();
    if (!t) {
      if (value) onChange('');
      return;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(t) && isValid(parseISO(t)) && t !== value) {
      onChange(t);
    }
  };

  return (
    <FormInput
      label={label}
      value={text}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      placeholder={placeholder ?? 'YYYY-MM-DD'}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}
