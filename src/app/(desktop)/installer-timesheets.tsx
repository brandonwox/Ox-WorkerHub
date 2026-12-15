import { StyleSheet, View } from 'react-native';

import { AccessDenied } from '@/components/desktop/AccessDenied';
import { InstallerTimesheets } from '@/components/mobile/InstallerTimesheets';
import { useCurrentRole, useIsForeman } from '@/store/useAppStore';

/**
 * A foreman installer's own timesheet history on the web console, in a
 * centered column. Installers who aren't foremen don't clock in, so they
 * have no Timesheets.
 */
export default function InstallerTimesheetsPage() {
  const role = useCurrentRole();
  const isForeman = useIsForeman();
  if (role !== 'installer' || !isForeman) return <AccessDenied />;

  return (
    <View style={styles.wrap}>
      <View style={styles.column}>
        <InstallerTimesheets />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: 720,
  },
});
