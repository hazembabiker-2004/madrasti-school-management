import type { Database } from "../../integrations/supabase/types";
import { fetchAllPages, mayAcceptInvitations, type Mark, type PermRow } from "./logic";
import {
  isNetworkError,
  NO_ORG,
  QueueFullError,
  ScopeChangedError,
  withTimeout,
  type OfflineScope,
} from "./offline-core";
import {
  assertOfflineScope,
  cachedRead,
  cachedReadMeta,
  enqueueOfflineBatch,
  getOfflineScope,
  isKnownOffline,
  noteNetworkFailure,
  noteNetworkSuccess,
  registerOfflineClearListener,
  registerOfflineExecutor,
  updateCachedValue,
  writeOrQueue,
  WRITE_TIMEOUT_MS,
} from "./offline-store";
import { supabase } from "./supabase";

// Same contracts as the web app: RLS-scoped reads and trusted RPC writes.
// Row shapes are declared here (the generated Database types in
// expo/integrations/supabase/types.ts cover the full schema); the
// database stays the authority.
//
// Offline contract (offline-core/queue/store): every read below is
// cached per user+organization and served stale — marked as such in the
// banner — when the transport fails; every write below is queued
// durably on transport failure and replayed FIFO. Server answers are
// never masked by cache and never queued.
const db = supabase;

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL = {
  context: 7 * DAY_MS,
  reference: 7 * DAY_MS, // sections, terms, subjects, names, teachers, branches
  timetable: 3 * DAY_MS,
  results: 3 * DAY_MS,
  notifications: 2 * DAY_MS,
  invoices: 2 * DAY_MS,
  register: 2 * DAY_MS,
  unread: 12 * 60 * 60 * 1000,
} as const;

/** Current user paired with the requested org; null before sign-in. */
function scopeFor(orgId: string): OfflineScope | null {
  const scope = getOfflineScope();
  return scope ? { userId: scope.userId, orgId } : null;
}

/**
 * The signed-in scope for a write to `orgId`. Every write carries its
 * organization explicitly and is refused when it is not the current
 * one, so a stale screen from a previous organization can never queue
 * or send its session under the new organization's scope.
 */
function assertOrgScope(orgId: string): OfflineScope {
  const scope = getOfflineScope();
  if (!scope || scope.orgId !== orgId) throw new ScopeChangedError();
  assertOfflineScope(scope);
  return scope;
}

/** The save landed but the close was rejected by the server. */
export class SaveDoneCloseFailedError extends Error {
  readonly code = "save_done_close_failed";
  constructor(cause: unknown) {
    super("Attendance saved, but closing the register failed");
    this.name = "SaveDoneCloseFailedError";
    this.cause = cause;
  }
}

function unwrap<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}

export type Membership = {
  membership_id: string;
  organization_id: string;
  name: string;
  name_en: string | null;
  slug: string;
  status: string;
  locale: string;
};

export type Ctx = {
  user_id: string;
  account: {
    email: string | null;
    display_name: string | null;
    preferred_locale: string;
    status: string;
  } | null;
  platform_permissions: string[];
  needs_setup: boolean;
  memberships: Membership[];
};

/**
 * Claim pending invitations for a confirmed email, exactly like the web
 * login. Failure never blocks sign-in: my_context is the source of truth
 * and the claim is idempotent, so the next sign-in retries it.
 */
export async function claimInvitations(
  user: { email_confirmed_at?: string | null } | null | undefined,
): Promise<void> {
  if (!mayAcceptInvitations(user)) return;
  // Bounded: on a weak connection this must not hang sign-in; the claim
  // is idempotent and the next sign-in retries it.
  await withTimeout(
    (async () => {
      await db.rpc("accept_invitations").then(
        () => undefined,
        () => undefined,
      );
    })(),
    8_000,
  ).catch(() => undefined);
}

export async function fetchContext(): Promise<Ctx> {
  const scope = getOfflineScope();
  const userId = scope?.userId ?? null;
  return cachedRead({
    // Context precedes organization choice, so it is scoped to the user
    // alone (NO_ORG); it contains memberships, never another user's data.
    scope: scope ? { userId: scope.userId, orgId: NO_ORG } : null,
    name: "context",
    ttlMs: TTL.context,
    load: async () => unwrap(await db.rpc("my_context")) as Ctx,
    // Identity is verified on the payload itself: a context fetched
    // under a session that changed mid-read belongs to the new user and
    // must never be cached — or returned — as the previous user's.
    validate: (ctx) => userId === null || ctx.user_id === userId,
    // Platform permissions are not used by any Expo screen and are not
    // kept on the device; the fresh return value is untouched.
    serialize: (ctx) => ({ ...ctx, platform_permissions: [] }),
  });
}

export async function fetchPermissions(orgId: string): Promise<PermRow[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "permissions",
    ttlMs: TTL.context,
    load: async () => unwrap(await db.rpc("my_permissions", { _org: orgId })) as PermRow[],
  });
}

export type Section = {
  id: string;
  branch_id: string;
  academic_year_id: string;
  homeroom_staff_id: string | null;
  name: string;
  code: string;
  status: string;
};

export type Term = { id: string; academic_year_id: string; name: string; status: string };
export type Subject = { id: string; name: string; name_en: string | null; code: string };

export async function fetchSections(orgId: string): Promise<Section[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "sections",
    ttlMs: TTL.reference,
    load: () =>
      fetchAllPages<Section>((from, to) =>
        db
          .from("class_sections")
          .select("id,branch_id,academic_year_id,homeroom_staff_id,name,code,status")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("code")
          .order("id")
          .range(from, to),
      ),
  });
}

export async function fetchTerms(orgId: string): Promise<Term[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "terms",
    ttlMs: TTL.reference,
    load: () =>
      fetchAllPages<Term>((from, to) =>
        db
          .from("academic_terms")
          .select("id,academic_year_id,name,status")
          .eq("organization_id", orgId)
          .order("sort_order")
          .order("id")
          .range(from, to),
      ),
  });
}

export async function fetchSubjects(orgId: string): Promise<Subject[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "subjects",
    ttlMs: TTL.reference,
    load: () =>
      fetchAllPages<Subject>((from, to) =>
        db
          .from("subjects")
          .select("id,name,name_en,code")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("code")
          .order("id")
          .range(from, to),
      ),
  });
}

/** Student display names only — never national id or birth date on mobile. */
export async function fetchStudentNames(orgId: string): Promise<Map<string, string>> {
  return cachedRead<Map<string, string>, [string, string][]>({
    scope: scopeFor(orgId),
    name: "student-names",
    ttlMs: TTL.reference,
    serialize: (names) => [...names.entries()],
    deserialize: (entries) => new Map(entries),
    load: async () => {
      const students = await fetchAllPages<{ id: string; person_id: string }>((from, to) =>
        db
          .from("students")
          .select("id,person_id")
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to),
      );
      const persons = await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
        db
          .from("persons")
          .select("id,full_name")
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to),
      );
      const byPerson = new Map(persons.map((p) => [p.id, p.full_name]));
      return new Map(students.map((s) => [s.id, byPerson.get(s.person_id) ?? s.id.slice(0, 8)]));
    },
  });
}

// --- Attendance (phase 08 RPCs) ---

export type AttendanceSession = {
  id: string;
  class_section_id: string;
  session_date: string;
  status: string;
};

export type AttendanceRecord = {
  id: string;
  student_id: string;
  status: Mark["status"];
  minutes_late: number | null;
};

export type OpenRegister = {
  session: AttendanceSession | null;
  records: AttendanceRecord[];
  /** True when served from the local cache because the network failed. */
  stale: boolean;
};

// Where each opened register is cached, so a queued save/close can patch
// the cached copy and reopening it offline shows the user's own state.
// Bounded, and wiped for a user on sign-out so a late patch can never
// resurrect that user's cached register after the clear.
const REGISTER_CACHE_KEYS_MAX = 50;
const registerCacheKeys = new Map<string, { scope: OfflineScope; name: string }>();
registerOfflineClearListener((userId) => {
  for (const [sessionId, key] of registerCacheKeys) {
    if (key.scope.userId === userId) registerCacheKeys.delete(sessionId);
  }
});

async function openRegisterRemote(orgId: string, sectionId: string, date: string) {
  const sessionId = unwrap(
    await db.rpc("open_attendance_session", {
      _org: orgId,
      _section: sectionId,
      _date: date,
      _type: "daily",
      // _period/_subject/_teacher default to null in SQL; omitting them
      // is the same call the generated types describe.
    }),
  ) as string;
  const rawRecords = await fetchAllPages<
    Omit<AttendanceRecord, "status"> & { status: string | null }
  >((from, to) =>
    db
      .from("attendance_records")
      .select("id,student_id,status,minutes_late")
      .eq("organization_id", orgId)
      .eq("session_id", sessionId)
      .order("id")
      .range(from, to),
  );
  // The generated row type is string; narrow to the mark union, treating
  // anything unexpected as unmarked rather than inventing a status.
  const records: AttendanceRecord[] = rawRecords.map((record) => ({
    ...record,
    status:
      record.status === "present" ||
      record.status === "absent" ||
      record.status === "late" ||
      record.status === "excused"
        ? record.status
        : null,
  }));
  const sessions = unwrap(
    await db
      .from("attendance_sessions")
      .select("id,class_section_id,session_date,status")
      .eq("id", sessionId),
  ) as AttendanceSession[];
  return { session: sessions[0] ?? null, records };
}

/**
 * Open today's register. The session itself is created by the server
 * (its id, roster and uniqueness are the database's authority), so a
 * register that was never opened online cannot be invented offline.
 * One that was opened is cached per section+date: offline, the cached
 * register reopens with its real session id and saves queue against it.
 */
export async function openRegister(
  orgId: string,
  sectionId: string,
  date: string,
): Promise<OpenRegister> {
  const scope = scopeFor(orgId);
  const name = `register:${sectionId}:${date}`;
  const meta = await cachedReadMeta({
    scope,
    name,
    ttlMs: TTL.register,
    load: () => openRegisterRemote(orgId, sectionId, date),
  });
  if (scope && meta.data.session && getOfflineScope()?.userId === scope.userId) {
    registerCacheKeys.delete(meta.data.session.id);
    registerCacheKeys.set(meta.data.session.id, { scope, name });
    while (registerCacheKeys.size > REGISTER_CACHE_KEYS_MAX) {
      const oldest = registerCacheKeys.keys().next().value;
      if (oldest === undefined) break;
      registerCacheKeys.delete(oldest);
    }
  }
  return { ...meta.data, stale: meta.stale };
}

async function patchCachedRegister(
  sessionId: string,
  patch: (register: { session: AttendanceSession | null; records: AttendanceRecord[] }) => {
    session: AttendanceSession | null;
    records: AttendanceRecord[];
  },
): Promise<void> {
  const key = registerCacheKeys.get(sessionId);
  if (!key) return;
  // Only the owning user, still signed in, may patch their cached
  // register; updateCachedValue re-checks after its await as well.
  if (getOfflineScope()?.userId !== key.scope.userId) {
    registerCacheKeys.delete(sessionId);
    return;
  }
  await updateCachedValue(key.scope, key.name, TTL.register, patch);
}

async function patchRegisterMarks(sessionId: string, snapshot: readonly Mark[]): Promise<void> {
  await patchCachedRegister(sessionId, (register) => ({
    ...register,
    records: register.records.map((record) => {
      const mark = snapshot.find((m) => m.studentId === record.student_id);
      return mark
        ? {
            ...record,
            status: mark.status,
            minutes_late:
              mark.status === "late" && mark.minutesLate ? Number(mark.minutesLate) : null,
          }
        : record;
    }),
  }));
}

async function patchRegisterClosed(sessionId: string): Promise<void> {
  await patchCachedRegister(sessionId, (register) => ({
    ...register,
    session: register.session ? { ...register.session, status: "closed" } : register.session,
  }));
}

async function saveRegisterRemote(sessionId: string, marks: readonly Mark[]): Promise<number> {
  return unwrap(
    await db.rpc("save_attendance", {
      _session: sessionId,
      _marks: marks
        .filter((m) => m.status !== null)
        .map((m) => ({
          student_id: m.studentId,
          status: m.status,
          minutes_late: m.status === "late" ? Number(m.minutesLate) : null,
          note: null,
        })),
    }),
  ) as number;
}

/**
 * Save marks now, or queue them durably when the network fails.
 * `queued: true` means «حُفظ محلياً وسيُزامن» — the screen must say so
 * instead of showing an error. Server rejections still throw, and a
 * write for an organization that is no longer current is refused.
 */
export async function saveRegister(
  orgId: string,
  sessionId: string,
  marks: readonly Mark[],
): Promise<{ queued: boolean; saved: number }> {
  const scope = assertOrgScope(orgId);
  const snapshot = marks.map((mark) => ({ ...mark }));
  const outcome = await writeOrQueue(
    { kind: "saveRegister", sessionId, marks: snapshot },
    () => saveRegisterRemote(sessionId, snapshot),
    scope,
  );
  await patchRegisterMarks(sessionId, snapshot);
  return { queued: outcome.queued, saved: outcome.value ?? 0 };
}

async function closeRegisterRemote(sessionId: string): Promise<void> {
  unwrap(await db.rpc("close_attendance_session", { _session: sessionId }));
}

/** Close now, or queue the close behind any queued save. */
export async function closeRegister(
  orgId: string,
  sessionId: string,
): Promise<{ queued: boolean }> {
  const scope = assertOrgScope(orgId);
  const outcome = await writeOrQueue(
    { kind: "closeRegister", sessionId },
    () => closeRegisterRemote(sessionId),
    scope,
  );
  await patchRegisterClosed(sessionId);
  return { queued: outcome.queued };
}

/**
 * Save and close as one user action, without the partial-full trap:
 * - Known offline, or the save fails on transport: save + close queue
 *   atomically — both persisted or QueueFullError with neither.
 * - Save sent, close fails on transport: the close queues alone; if
 *   even that does not fit, `partial: true` says plainly that the
 *   marks are saved and the close was NOT queued.
 * - Save sent, close rejected by the server: SaveDoneCloseFailedError,
 *   so the screen never reports a plain failure for saved marks.
 */
export async function saveAndCloseRegister(
  orgId: string,
  sessionId: string,
  marks: readonly Mark[],
): Promise<{ queued: boolean; partial: boolean }> {
  const scope = assertOrgScope(orgId);
  const snapshot = marks.map((mark) => ({ ...mark }));
  const savePayload = { kind: "saveRegister" as const, sessionId, marks: snapshot };
  const closePayload = { kind: "closeRegister" as const, sessionId };

  if (isKnownOffline()) {
    await enqueueOfflineBatch([savePayload, closePayload], scope);
    await patchRegisterMarks(sessionId, snapshot);
    await patchRegisterClosed(sessionId);
    return { queued: true, partial: false };
  }
  try {
    assertOfflineScope(scope);
    await withTimeout(saveRegisterRemote(sessionId, snapshot), WRITE_TIMEOUT_MS);
    noteNetworkSuccess();
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    noteNetworkFailure();
    await enqueueOfflineBatch([savePayload, closePayload], scope);
    await patchRegisterMarks(sessionId, snapshot);
    await patchRegisterClosed(sessionId);
    return { queued: true, partial: false };
  }
  await patchRegisterMarks(sessionId, snapshot);
  try {
    assertOfflineScope(scope);
    await withTimeout(closeRegisterRemote(sessionId), WRITE_TIMEOUT_MS);
    noteNetworkSuccess();
  } catch (err) {
    if (isNetworkError(err)) {
      noteNetworkFailure();
      try {
        await enqueueOfflineBatch([closePayload], scope);
      } catch (queueErr) {
        if (queueErr instanceof QueueFullError) return { queued: false, partial: true };
        throw queueErr;
      }
      await patchRegisterClosed(sessionId);
      return { queued: true, partial: false };
    }
    if (err instanceof ScopeChangedError) {
      // The user switched scope after the save landed: preserve the
      // close sealed under its owner's queue instead of sending it
      // under the new session.
      try {
        await enqueueOfflineBatch([closePayload], scope);
      } catch (queueErr) {
        if (queueErr instanceof QueueFullError) return { queued: false, partial: true };
        throw queueErr;
      }
      return { queued: true, partial: false };
    }
    throw new SaveDoneCloseFailedError(err);
  }
  await patchRegisterClosed(sessionId);
  return { queued: false, partial: false };
}

// --- Timetable (phase 10) ---

export type TimetableEntry = {
  id: string;
  class_section_id: string;
  teacher_staff_id: string | null;
  subject_id: string;
  day_of_week: number;
  period: number;
  starts_at: string | null;
  ends_at: string | null;
};

export async function fetchTimetable(orgId: string, termId: string): Promise<TimetableEntry[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: `timetable:${termId}`,
    ttlMs: TTL.timetable,
    load: () =>
      fetchAllPages<TimetableEntry>((from, to) =>
        db
          .from("timetable_entries")
          .select(
            "id,class_section_id,teacher_staff_id,subject_id,day_of_week,period,starts_at,ends_at",
          )
          .eq("organization_id", orgId)
          .eq("academic_term_id", termId)
          .eq("status", "active")
          .order("day_of_week")
          .order("period")
          .order("id")
          .range(from, to),
      ),
  });
}

// --- Published results (phase 09 RPC) ---

export type GradeResultRow = {
  student_id: string;
  subject_id: string;
  percent: number | null;
};

export async function fetchResults(
  orgId: string,
  sectionId: string,
  termId: string,
): Promise<GradeResultRow[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: `results:${sectionId}:${termId}`,
    ttlMs: TTL.results,
    load: async () => {
      // Set-returning RPC: page past the PostgREST 1000-row cap over the
      // group-by key (student_id, subject_id), same contract as the web.
      const rows = await fetchAllPages<GradeResultRow>((from, to) =>
        db
          .rpc("grade_results", { _org: orgId, _section: sectionId, _term: termId })
          .order("student_id", { ascending: true })
          .order("subject_id", { ascending: true })
          .range(from, to),
      );
      return rows.map((r) => ({ ...r, percent: r.percent === null ? null : Number(r.percent) }));
    },
  });
}

// --- Notifications & search (phase 12 RPCs) ---

export type AppNotification = {
  id: string;
  kind: string;
  severity: string;
  title_ar: string;
  title_en: string;
  body_ar: string | null;
  body_en: string | null;
  read_at: string | null;
  archived_at: string | null;
  created_at: string;
};

export async function fetchNotifications(orgId: string): Promise<AppNotification[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "notifications",
    ttlMs: TTL.notifications,
    load: async () =>
      unwrap(
        await db.rpc("my_notifications", { _org: orgId, _filter: "all", _limit: 100, _offset: 0 }),
      ) as AppNotification[],
  });
}

export async function fetchUnreadCount(orgId: string): Promise<number> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "unread-count",
    ttlMs: TTL.unread,
    load: async () => Number(unwrap(await db.rpc("my_unread_notifications", { _org: orgId })) ?? 0),
  });
}

async function setNotificationStateRemote(
  id: string,
  read: boolean | null,
  archived: boolean | null,
): Promise<void> {
  // _read/_archived are nullable in SQL (null = leave unchanged); the
  // generated Args mark them required booleans. Honest shape here, one
  // cast at the rpc boundary for that generator gap.
  type GeneratedArgs = Database["public"]["Functions"]["set_notification_state"]["Args"];
  const args: Omit<GeneratedArgs, "_read" | "_archived"> & {
    _read: boolean | null;
    _archived: boolean | null;
  } = { _notification: id, _read: read, _archived: archived };
  unwrap(await db.rpc("set_notification_state", args as GeneratedArgs));
}

/** Apply now, or queue durably when the network fails. */
export async function setNotificationState(
  orgId: string,
  id: string,
  read: boolean | null,
  archived: boolean | null,
): Promise<{ queued: boolean }> {
  const scope = assertOrgScope(orgId);
  const outcome = await writeOrQueue(
    { kind: "setNotificationState", notificationId: id, read, archived },
    () => setNotificationStateRemote(id, read, archived),
    scope,
  );
  return { queued: outcome.queued };
}

async function markAllReadRemote(orgId: string): Promise<number> {
  return Number(unwrap(await db.rpc("mark_all_notifications_read", { _org: orgId })) ?? 0);
}

/** Apply now, or queue durably when the network fails. */
export async function markAllRead(orgId: string): Promise<{ queued: boolean; count: number }> {
  // A write for an organization that is no longer current is refused,
  // never sent or queued under the wrong scope.
  const scope = assertOrgScope(orgId);
  const outcome = await writeOrQueue(
    { kind: "markAllRead" },
    () => markAllReadRemote(orgId),
    scope,
  );
  return { queued: outcome.queued, count: outcome.value ?? 0 };
}

export type SearchHit = {
  kind: string;
  id: string;
  title: string;
  subtitle: string;
  link_path: string;
};

export async function globalSearch(orgId: string, query: string): Promise<SearchHit[]> {
  // Search is not cached (results must be current), but it still gets
  // the weak-connection deadline and feeds the connectivity indicator.
  try {
    const hits = await withTimeout(
      (async () =>
        unwrap(
          await db.rpc("global_search", { _org: orgId, _q: query, _limit: 30 }),
        ) as SearchHit[])(),
      WRITE_TIMEOUT_MS,
    );
    noteNetworkSuccess();
    return hits;
  } catch (err) {
    if (isNetworkError(err)) noteNetworkFailure();
    throw err;
  }
}

// --- Finance (phase 11, permission-gated by RLS) ---

export type Invoice = {
  id: string;
  student_id: string;
  invoice_number: string;
  status: string;
  currency_code: string;
  total: number;
  paid_total: number;
  balance: number;
  due_date: string | null;
};

export async function fetchInvoices(orgId: string): Promise<Invoice[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "invoices",
    ttlMs: TTL.invoices,
    load: async () => {
      const rows = await fetchAllPages<Invoice>((from, to) =>
        db
          .from("student_invoices")
          .select(
            "id,student_id,invoice_number,status,currency_code,total,paid_total,balance,due_date",
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      );
      return rows.map((r) => ({
        ...r,
        total: Number(r.total),
        paid_total: Number(r.paid_total),
        balance: Number(r.balance),
      }));
    },
  });
}

export type Teacher = {
  id: string;
  name: string;
  status: string;
  staffType: string;
  branchId: string | null;
};

export type Branch = { id: string; name: string };

/** Branch names for picker labels (same-name teachers told apart). */
export async function fetchBranches(orgId: string): Promise<Branch[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "branches",
    ttlMs: TTL.reference,
    load: () =>
      fetchAllPages<Branch>((from, to) =>
        db
          .from("branches")
          .select("id,name")
          .eq("organization_id", orgId)
          .order("name")
          .order("id")
          .range(from, to),
      ),
  });
}

/**
 * Teachers for the teacher timetable picker (the web TeacherGrid contract:
 * staff_members + person names). RLS requires staff.view; callers must
 * check the permission first and show an honest unavailable state without
 * it. Name, staff type and branch only — no phone/email/identifiers
 * on mobile; type/branch tell same-name teachers apart in the picker.
 */
export async function fetchTeachers(orgId: string): Promise<Teacher[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "teachers",
    ttlMs: TTL.reference,
    load: async () => {
      const staff = await fetchAllPages<{
        id: string;
        person_id: string;
        status: string;
        staff_type: string;
        branch_id: string | null;
      }>((from, to) =>
        db
          .from("staff_members")
          .select("id,person_id,status,staff_type,branch_id")
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to),
      );
      const persons = await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
        db
          .from("persons")
          .select("id,full_name")
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to),
      );
      const byPerson = new Map(persons.map((p) => [p.id, p.full_name]));
      return staff
        .map((row) => ({
          id: row.id,
          name: byPerson.get(row.person_id) ?? row.id.slice(0, 8),
          status: row.status,
          staffType: row.staff_type,
          branchId: row.branch_id,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "ar"));
    },
  });
}

// How a queued operation is actually sent when connectivity returns.
// Registered here, where the raw RPCs live. The executor verifies the
// signed-in user+organization is exactly the operation's owner before
// dispatching and again after the send: if the scope changed meanwhile,
// ScopeChangedError leaves the operation queued untouched for its owner
// instead of sending — or counting as sent — under another session.
// Every kind is idempotent on replay (save upserts the كشف, close and
// notification state set absolute values), which is what makes the
// timeout-then-queue path and a post-send scope change safe.
registerOfflineExecutor(async (op) => {
  const owner: OfflineScope = { userId: op.userId, orgId: op.orgId };
  assertOfflineScope(owner);
  const payload = op.payload;
  switch (payload.kind) {
    case "saveRegister":
      await withTimeout(saveRegisterRemote(payload.sessionId, payload.marks), WRITE_TIMEOUT_MS);
      break;
    case "closeRegister":
      await withTimeout(closeRegisterRemote(payload.sessionId), WRITE_TIMEOUT_MS);
      break;
    case "setNotificationState":
      await withTimeout(
        setNotificationStateRemote(payload.notificationId, payload.read, payload.archived),
        WRITE_TIMEOUT_MS,
      );
      break;
    case "markAllRead":
      await withTimeout(markAllReadRemote(op.orgId), WRITE_TIMEOUT_MS);
      break;
    default:
      // Unreachable: stored operations are fully validated on load and
      // unknown kinds are quarantined, never executed.
      throw new Error("Unknown queued operation kind");
  }
  assertOfflineScope(owner);
});
