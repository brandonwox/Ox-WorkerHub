import { Alert, Platform } from 'react-native';

/**
 * Ask "are you sure?" and run `onConfirm` on yes. Native shows the system
 * alert with Cancel + the confirm button; in a browser (where react-native-web's
 * Alert.alert does nothing) it uses the browser's confirm dialog instead.
 */
export function confirmAction(options: {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
}): void {
  const { title, message, confirmLabel, destructive, onConfirm } = options;
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: confirmLabel,
      style: destructive ? 'destructive' : 'default',
      onPress: onConfirm,
    },
  ]);
}
