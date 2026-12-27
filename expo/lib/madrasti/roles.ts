import { can, canAllWithoutDeny, type PermRow } from "./logic";

/**
 * Role-shaped navigation for the Expo app (wave-uiux audit, gap 1):
 * every member sees only their own daily tasks. This is UX filtering
 * only — the server (RLS + RPC permission checks) stays the authority,
 * and each screen keeps its own gate before any fetch, so a deep link
 * to a hidden tab still lands on the denied state and fetches nothing.
 *
 * Honest data boundary: the current API exposes no student/guardian
 * identity. There is no student or guardian role, `my_context` does
 * not return the member's person link, and timetable / attendance /
 * results / invoices all require staff permissions server-side. So a
 * "family" member here is exactly a member holding no staff-task
 * permission; their «صفحتي» shows what truly reaches their account
 * (their own notifications) and says plainly what does not reach it
 * yet, instead of inventing a child link the API cannot prove.
 */

/** Subscription, audit, roles, users, organization settings: never a
 *  tab or shortcut in this app, for anyone. Listed so tests can pin
 *  that holding them adds no surface and never makes a family member. */
export const MANAGEMENT_PERMISSIONS = [
  "subscriptions.view",
  "subscriptions.manage",
  "audit_logs.view",
  "roles.view",
  "roles.create",
  "roles.update",
  "roles.delete",
  "roles.assign_permissions",
  "users.view",
  "users.create",
  "users.update",
  "users.suspend",
  "users.assign_roles",
  "organizations.update",
  "organizations.manage",
  "permissions.view",
  "permissions.manage",
  "registration.configure",
] as const;

/** Permissions that mean "this member works at the school". */
const STAFF_TASK_PERMISSIONS = [
  "attendance.view",
  "attendance.record",
  "timetable.view",
  "grades.view",
  "finance.view",
  "students.view",
  "students.manage",
  "staff.view",
  "staff.manage",
  "academics.view",
  "academics.manage",
  "enrollments.view",
  "enrollments.manage",
  "branches.view",
  "departments.view",
  "reports.view",
  "notifications.send",
] as const;

export type Persona = "management" | "staff" | "family";

/**
 * Who the navigation is shaped for, from effective permissions alone
 * (deny-aware via logic.can). Management keys win over staff tasks;
 * a member with neither is family (student/guardian-type account, or
 * a viewer the school gave nothing to do yet).
 */
export function persona(perms: readonly PermRow[]): Persona {
  if (MANAGEMENT_PERMISSIONS.some((key) => can(perms, key))) return "management";
  if (STAFF_TASK_PERMISSIONS.some((key) => can(perms, key))) return "staff";
  return "family";
}

export type TabKey =
  "index" | "me" | "attendance" | "timetable" | "results" | "notifications" | "more";

/**
 * The tabs this member actually gets, in register order. Home,
 * notifications (always the member's own) and more are for everyone;
 * «صفحتي» is the family member's page; attendance/timetable/results
 * exist only with the permission their screen already requires.
 */
export function visibleTabs(perms: readonly PermRow[]): TabKey[] {
  const tabs: TabKey[] = ["index"];
  if (persona(perms) === "family") tabs.push("me");
  if (can(perms, "attendance.view") || can(perms, "attendance.record")) tabs.push("attendance");
  if (can(perms, "timetable.view")) tabs.push("timetable");
  if (can(perms, "grades.view")) tabs.push("results");
  tabs.push("notifications", "more");
  return tabs;
}

/**
 * Global search only ever returns rows the member may view
 * (students/staff/sections/branches, permission-filtered server-side),
 * so the shortcut is offered only when one of those can return a hit.
 */
export function canSearch(perms: readonly PermRow[]): boolean {
  return (
    can(perms, "students.view") ||
    can(perms, "staff.view") ||
    can(perms, "academics.view") ||
    can(perms, "branches.view")
  );
}

export type ShortcutKey =
  | "register"
  | "attendance"
  | "invoices"
  | "timetable"
  | "results"
  | "me"
  | "notifications"
  | "search";

export type Shortcut = { key: ShortcutKey; primary: boolean };

/**
 * Today's tasks for the home screen, in the order the day asks for
 * them, with exactly one primary: the first task. A teacher opens the
 * register; an accountant opens invoices; a family member opens their
 * page. Invoices need the same org-wide finance grant the invoices
 * screen itself requires — a branch-scoped holder is not sent to a
 * screen that would refuse them.
 */
export function homeShortcuts(perms: readonly PermRow[]): Shortcut[] {
  const keys: ShortcutKey[] = [];
  if (persona(perms) === "family") {
    keys.push("me", "notifications");
  } else {
    if (can(perms, "attendance.record")) keys.push("register");
    else if (can(perms, "attendance.view")) keys.push("attendance");
    if (canAllWithoutDeny(perms, "finance.view")) keys.push("invoices");
    if (can(perms, "timetable.view")) keys.push("timetable");
    if (can(perms, "grades.view")) keys.push("results");
    keys.push("notifications");
    if (canSearch(perms)) keys.push("search");
  }
  return keys.map((key, index) => ({ key, primary: index === 0 }));
}

export type MeSectionKey = "timetable" | "attendance" | "results" | "fees" | "notifications";

export type MeSection = {
  key: MeSectionKey;
  /** "open" only when the data truly reaches this account today. */
  state: "open" | "unavailable";
};

/**
 * The «صفحتي» sections. Notifications are the member's own and always
 * open. The rest open only with the staff permission that gates the
 * underlying screen — without it the section renders an honest
 * "does not reach your account yet" state, never invented rows.
 */
export function meSections(perms: readonly PermRow[]): MeSection[] {
  return [
    { key: "notifications", state: "open" },
    { key: "timetable", state: can(perms, "timetable.view") ? "open" : "unavailable" },
    {
      key: "attendance",
      state:
        can(perms, "attendance.view") || can(perms, "attendance.record") ? "open" : "unavailable",
    },
    { key: "results", state: can(perms, "grades.view") ? "open" : "unavailable" },
    { key: "fees", state: canAllWithoutDeny(perms, "finance.view") ? "open" : "unavailable" },
  ];
}
