import { usesDesktopLayout } from '@/lib/layoutMode';
import { AppNotification, AppRole } from '@/types';

export interface NotificationTarget {
  pathname: string;
  params?: Record<string, string>;
}

/**
 * Where clicking/tapping a notification should take the recipient, or null
 * when it has no destination (e.g. `save_failed`, `qbt_push_result`). Every
 * notification row and toast routes through this — one map, no per-surface
 * special cases.
 *
 *  - Work-request notifications: on the scheduler's and field super's WEB
 *    console they open the role's work requests page with `openWorkRequest`
 *    popping that card's right sidebar (never the full-screen page — that's
 *    the mobile sheet). Exception: the scheduler's "Now" ping keeps its
 *    richer jump — the calendar with that card's quick-view POPUP open.
 *    Everything else (the phone layout, roles without a work requests page) opens the
 *    universal work request page. (`oc`/`oj`/`ow` are nonces so re-clicking
 *    a notification for the same target re-opens it.)
 *  - Job notifications open the job: the mobile job details page in the phone layout,
 *    or the role's jobs page on the web console with `openJob` popping the job's
 *    dashboard sidebar (the Finance Manager's jobs page has no sidebar, so
 *    theirs just lands on the list).
 */
export function notificationTarget(
  n: AppNotification,
  role: AppRole | null
): NotificationTarget | null {
  const workRequestId =
    typeof n.data?.workRequestId === 'string' ? n.data.workRequestId : undefined;
  const jobId = typeof n.data?.jobId === 'string' ? n.data.jobId : undefined;
  const nonce = Date.now().toString();

  // A calendar task reminder opens the Field Super's calendar on the task's
  // day (the day flashes, same as "View on calendar").
  if (n.type === 'task_reminder') {
    const date = typeof n.data?.date === 'string' ? n.data.date : undefined;
    if (!date || role !== 'field_super') return null;
    return {
      pathname: usesDesktopLayout() ? '/field-super-calendar' : '/calendar',
      params: { highlight: date, hl: nonce },
    };
  }

  if (
    n.type === 'work_request_now' &&
    role === 'scheduler' &&
    usesDesktopLayout() &&
    workRequestId
  ) {
    return {
      pathname: '/scheduler-calendar',
      params: { openCard: workRequestId, oc: nonce },
    };
  }
  if (workRequestId) {
    if (usesDesktopLayout()) {
      const workRequestsPage: Partial<Record<AppRole, string>> = {
        scheduler: '/scheduler-work-requests',
        field_super: '/field-super-work-requests',
      };
      const pathname = role ? workRequestsPage[role] : undefined;
      if (pathname) {
        return {
          pathname,
          params: { openWorkRequest: workRequestId, ow: nonce },
        };
      }
    }
    return { pathname: '/work-request/[id]', params: { id: workRequestId } };
  }
  if (jobId) {
    if (!usesDesktopLayout()) {
      return { pathname: '/job-site/[id]', params: { id: jobId } };
    }
    const jobsPage: Partial<Record<AppRole, string>> = {
      scheduler: '/scheduler-jobs',
      operator: '/operator-jobs',
      field_super: '/field-super-jobs',
      finance_manager: '/finance-manager-jobs',
    };
    const pathname = role ? jobsPage[role] : undefined;
    return pathname
      ? { pathname, params: { openJob: jobId, oj: nonce } }
      : null;
  }
  return null;
}
