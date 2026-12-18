import { Feather } from '@expo/vector-icons';
import {
  Briefcase,
  CalendarDays,
  Clock,
  FileText,
  type LucideIcon,
  NotepadText,
  Users,
} from 'lucide-react-native';
import { usesDesktopLayout } from '@/lib/layoutMode';
import { AppRole } from '@/types';

/** Human-readable role names. */
export const ROLE_LABELS: Record<AppRole, string> = {
  installer: 'Installer',
  scheduler: 'Scheduler',
  operator: 'Operator',
  field_super: 'Field Super',
  finance_manager: 'Finance Manager',
  developer: 'Developer',
};

/**
 * The app splits by FORM FACTOR, not by role: native (iOS/Android) renders the
 * mobile tab layout in `(mobile)`, web renders the desktop console (a top bar
 * with a page menu, no sidebar) in `(desktop)`. Every role has a home in both.
 */

/**
 * Every desktop page is role-prefixed so each route is owned by exactly one
 * role (e.g. the Operator's Jobs lives at /operator-jobs, the Field Super's at
 * /field-super-jobs).
 * Universal routes (/sign-in, /set-password, the /work-request/[id] modal) are not listed.
 */
export type DesktopHref =
  | '/scheduler-overview'
  | '/scheduler-calendar'
  | '/scheduler-jobs'
  | '/scheduler-work-requests'
  | '/scheduler-hours'
  | '/operator-jobs'
  | '/operator-people'
  | '/finance-manager-jobs'
  | '/finance-manager-timesheets'
  | '/field-super-overview'
  | '/field-super-work-requests'
  | '/field-super-jobs'
  | '/field-super-calendar'
  | '/installer-schedule'
  | '/installer-timesheets'
  | '/installer-pics'
  // The one shared page: every role gets the same Settings. Named
  // 'console-settings' because the mobile tab already owns '/settings' and
  // route groups don't namespace URLs.
  | '/console-settings';

export interface DesktopNavItem {
  href: DesktopHref;
  label: string;
  /** Lucide icon component (the page menu renders lucide, not Feather). */
  icon: LucideIcon;
}

/**
 * Pages each role sees in the desktop (web) console's page menu (the top-bar
 * dropdown that replaced the sidebar). Settings is deliberately absent — it's
 * reached via the top-right profile chip (AuthControl), not the menu.
 */
export const DESKTOP_NAV: Record<AppRole, DesktopNavItem[]> = {
  // A foreman's full set — non-foreman installers lose Timesheets
  // (see desktopNavFor).
  installer: [
    { href: '/installer-schedule', label: 'Schedule', icon: CalendarDays },
    { href: '/installer-timesheets', label: 'Timesheets', icon: FileText },
    // No live camera on web — the page offers file upload instead.
    { href: '/installer-pics', label: 'Jobs', icon: Briefcase },
  ],
  operator: [
    { href: '/operator-jobs', label: 'Jobs', icon: Briefcase },
    { href: '/operator-people', label: 'People', icon: Users },
  ],
  // Money-facing console: labor budgets + QBT mapping on jobs, and the
  // timesheet review the Operator used to own.
  finance_manager: [
    { href: '/finance-manager-jobs', label: 'Jobs', icon: Briefcase },
    {
      href: '/finance-manager-timesheets',
      label: 'Timesheets',
      icon: FileText,
    },
  ],
  scheduler: [
    // Overview is disabled for now (nav entry removed, page kept) — see
    // Dev Tracker. Calendar is the landing page instead.
    { href: '/scheduler-calendar', label: 'Calendar', icon: CalendarDays },
    // Every job (schedulers aren't scoped) — job dashboards + job creation.
    { href: '/scheduler-jobs', label: 'Jobs', icon: Briefcase },
    // Distinct route from the Field Super's '/field-super-work-requests' — the
    // Scheduler creates work requests across every job, not just their own.
    { href: '/scheduler-work-requests', label: 'Work Requests', icon: NotepadText },
    // Foremen's logged hours, a week at a time — hours only, never pay.
    { href: '/scheduler-hours', label: 'Foreman Hours', icon: Clock },
  ],
  field_super: [
    // Overview is disabled for now (nav entry removed, page kept) — see
    // Dev Tracker. Jobs is the landing page instead.
    // Distinct route from the Operator's '/operator-jobs', shown to the Field
    // Super as "Jobs".
    { href: '/field-super-jobs', label: 'Jobs', icon: Briefcase },
    { href: '/field-super-work-requests', label: 'Work Requests', icon: NotepadText },
    { href: '/field-super-calendar', label: 'Calendar', icon: CalendarDays },
  ],
  // Developer has no console of its own — it always views the app *as* another
  // role via the switcher, so this nav is only a type-required fallback.
  developer: [
    { href: '/operator-jobs', label: 'Jobs', icon: Briefcase },
  ],
};

/**
 * Mobile tab routes are generic (one file per tab in `(mobile)`), shared across
 * roles: `index` is each role's home and screens branch by role inside. Names
 * never collide with the role-prefixed desktop routes.
 */
export type MobileTabName =
  | 'index'
  | 'overview'
  | 'timesheets'
  | 'people'
  | 'backlog'
  | 'jobs'
  | 'calendar'
  | 'pics'
  | 'settings';

/** Every tab file in the `(mobile)` group — used to declare and gate them. */
export const MOBILE_TAB_NAMES: MobileTabName[] = [
  'index',
  'overview',
  'timesheets',
  'people',
  'backlog',
  'jobs',
  'calendar',
  'pics',
  'settings',
];

export interface MobileNavItem {
  name: MobileTabName;
  label: string;
  icon: keyof typeof Feather.glyphMap;
}

/** Tabs each role sees on the phone, in tab-bar order. `index` is always present. */
export const MOBILE_NAV: Record<AppRole, MobileNavItem[]> = {
  // A foreman's full set — non-foreman installers lose Timesheets
  // (see mobileNavFor).
  installer: [
    { name: 'timesheets', label: 'Timesheets', icon: 'file-text' },
    { name: 'index', label: 'Schedule', icon: 'calendar' },
    // The former "Pics" tab — now the installer's job dashboard (route file
    // stays pics.tsx; the field_super already owns the 'jobs' tab name).
    { name: 'pics', label: 'Jobs', icon: 'briefcase' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
  scheduler: [
    // Overview is disabled for now (tab removed, page kept) — see Dev Tracker.
    { name: 'index', label: 'Calendar', icon: 'calendar' },
    { name: 'backlog', label: 'Backlog', icon: 'inbox' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
  operator: [
    { name: 'index', label: 'Jobs', icon: 'briefcase' },
    { name: 'people', label: 'People', icon: 'users' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
  finance_manager: [
    { name: 'index', label: 'Jobs', icon: 'briefcase' },
    { name: 'timesheets', label: 'Timesheets', icon: 'file-text' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
  field_super: [
    // Overview is disabled for now (tab removed, page kept) — see Dev Tracker.
    { name: 'index', label: 'Work Requests', icon: 'clipboard' },
    { name: 'jobs', label: 'Jobs', icon: 'briefcase' },
    { name: 'calendar', label: 'Calendar', icon: 'calendar' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
  // The Developer picks a role to view as from Settings; until then the home
  // tab shows a pointer there.
  developer: [
    { name: 'index', label: 'Home', icon: 'home' },
    { name: 'settings', label: 'Settings', icon: 'settings' },
  ],
};

/**
 * Timesheets (and the clock on the Schedule) are for crew FOREMEN only: a
 * non-foreman installer never clocks in, so their Timesheets page/tab is
 * dropped. Every other role keeps its nav as is.
 */
function dropsTimesheets(role: AppRole, isForeman: boolean): boolean {
  return role === 'installer' && !isForeman;
}

/** Desktop page menu for this worker — DESKTOP_NAV minus foreman-only pages. */
export function desktopNavFor(
  role: AppRole,
  isForeman: boolean
): DesktopNavItem[] {
  return dropsTimesheets(role, isForeman)
    ? DESKTOP_NAV[role].filter((item) => item.href !== '/installer-timesheets')
    : DESKTOP_NAV[role];
}

/** Phone tabs for this worker — MOBILE_NAV minus foreman-only tabs. */
export function mobileNavFor(
  role: AppRole,
  isForeman: boolean
): MobileNavItem[] {
  return dropsTimesheets(role, isForeman)
    ? MOBILE_NAV[role].filter((item) => item.name !== 'timesheets')
    : MOBILE_NAV[role];
}

/** URL path a mobile tab renders at (`index` is the group root). */
export function mobilePathForTab(name: MobileTabName): string {
  return name === 'index' ? '/' : `/${name}`;
}

/** Landing route for a role on the desktop (web) console. */
export function desktopHomeHref(role: AppRole): DesktopHref {
  switch (role) {
    case 'installer':
      return '/installer-schedule';
    case 'operator':
      return '/operator-jobs';
    // Overview is disabled for now — Schedulers land on the Calendar, Field
    // Supers on their Jobs.
    case 'scheduler':
      return '/scheduler-calendar';
    case 'field_super':
      return '/field-super-jobs';
    case 'finance_manager':
      return '/finance-manager-jobs';
    case 'developer':
      return '/operator-jobs';
  }
}

/**
 * Landing route for a role in the current layout — the desktop console home
 * on the web console, the mobile home tab on phones (native or the web app on
 * a phone, see lib/layoutMode). Used by the gates to redirect on sign-in/switch.
 */
export function roleHomeHref(role: AppRole): '/' | DesktopHref {
  return usesDesktopLayout() ? desktopHomeHref(role) : '/';
}

/**
 * Every desktop route a role is allowed to open. Settings is accessible to
 * every role even though the page menu doesn't list it (it's reached via the top-right
 * profile chip) — without this the layout's route gate would bounce the
 * chip's navigation straight back home.
 */
export function desktopAccessibleHrefs(
  role: AppRole,
  isForeman: boolean
): DesktopHref[] {
  const shared: DesktopHref[] = ['/console-settings'];
  // Developer roams the whole console (it views *as* other roles for testing),
  // so it isn't gated to a single role's nav.
  if (role === 'developer') {
    return [
      ...Object.values(DESKTOP_NAV)
        .flat()
        .map((item) => item.href),
      ...shared,
    ];
  }
  return [
    ...desktopNavFor(role, isForeman).map((item) => item.href),
    ...shared,
  ];
}

/**
 * Whether `role` may view desktop `pathname`. Matches a nav href exactly or as
 * a path prefix (so `/operator-jobs/123` still counts as that section), while
 * keeping distinct routes like `/operator-jobs` and `/field-super-jobs` apart.
 */
export function roleCanAccessPath(
  role: AppRole,
  pathname: string,
  isForeman: boolean
): boolean {
  return desktopAccessibleHrefs(role, isForeman).some(
    (href) => pathname === href || pathname.startsWith(`${href}/`)
  );
}

/**
 * Whether `role` may view the mobile tab at `pathname`. Only polices known tab
 * paths — anything else (/work-request/[id], /sign-in, …) is outside the tab bar's
 * jurisdiction and always allowed.
 */
export function roleCanAccessMobilePath(
  role: AppRole,
  pathname: string,
  isForeman: boolean
): boolean {
  const isTabPath = MOBILE_TAB_NAMES.some(
    (name) => mobilePathForTab(name) === pathname
  );
  if (!isTabPath) return true;
  return mobileNavFor(role, isForeman).some(
    (item) => mobilePathForTab(item.name) === pathname
  );
}
