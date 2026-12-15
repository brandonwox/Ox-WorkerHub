import { AccessDenied } from '@/components/desktop/AccessDenied';
import { InstallerTimesheets } from '@/components/mobile/InstallerTimesheets';
import { OperatorTimesheetsMobile } from '@/components/mobile/OperatorTimesheetsMobile';
import { useCurrentRole, useIsForeman } from '@/store/useAppStore';

/** Timesheets tab — a foreman installer's own hours, or the Finance
    Manager's review (taken over from the Operator). Installers who aren't
    foremen don't clock in, so they have no Timesheets. */
export default function TimesheetsTab() {
  const role = useCurrentRole();
  const isForeman = useIsForeman();
  if (role === 'installer' && isForeman) return <InstallerTimesheets />;
  if (role === 'finance_manager') return <OperatorTimesheetsMobile />;
  return <AccessDenied />;
}
