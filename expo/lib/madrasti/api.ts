import type { Database } from "../../integrations/supabase/types";
import { sha256Hex } from "./encrypted-store";
import { fetchAllPages, MAX_SEARCH_QUERY_LENGTH, type Mark, type PermRow } from "./logic";
import {
  isNetworkError,
  NO_ORG,
  QueueFullError,
  ScopeChangedError,
  withTimeoutSignal,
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
  peekCachedValue,
  purgeCachedEntries,
  purgeRemovedOrgCache,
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

/**
 * Instant paint for screen reads: a valid cached copy is handed to
 * the screen immediately while the network revalidates (see
 * cachedReadMeta's onCached). Identity reads (context, permissions)
 * and the editable register deliberately do not take this — they
 * must wait for the server's current truth.
 */
export type InstantPaint<T> = (data: T) => void;

/**
 * Freshness windows (see cachedReadMeta's freshMs): reference lists
 * several screens share, and the unread count three surfaces ask
 * for in one open cycle, are served from cache inside the window
 * instead of paying a request per screen.
 */
const FRESH = { reference: 60_000, unread: 30_000 } as const;

function instant<T>(onCached?: InstantPaint<T>) {
  return onCached ? (meta: { data: T }) => onCached(meta.data) : undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Identity data (context + permissions) is cached for at most a day:
// a removed membership or revoked permission must not keep rendering
// (or serving cached org data) for a week. Online, the session layer
// revalidates far sooner (foreground + interval); this TTL is the
// offline bound, after which entry fails closed instead of trusting
// stale identity. Reference/name caches are bounded to two days.
const TTL = {
  context: DAY_MS,
  permissions: DAY_MS,
  reference: 2 * DAY_MS, // sections, terms, subjects, names, teachers, branches
  timetable: 2 * DAY_MS,
  results: 2 * DAY_MS,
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

/**
 * Refuse a screen-facing read for an organization that is no longer
 * current, so a stale screen (or a deep link replayed after an org
 * switch) cannot fetch or cache the previous organization's data under
 * the new session. NO_ORG (context still loading) is allowed; session
 * context/permission loads do not use this guard.
 */
function assertReadScope(orgId: string): void {
  const scope = getOfflineScope();
  if (scope && scope.orgId !== NO_ORG && scope.orgId !== orgId) {
    throw new ScopeChangedError();
  }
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
 * Invitations are never claimed automatically (wave324 vuln 7): signing
 * in, restoring a session, or setting a password must not join anyone to
 * an organization. Explicit per-organization accept/reject lives on the
 * web dashboard (PendingInvitations) and in Expo (app/invitations.tsx,
 * family-api.ts) against the consent RPC contract in
 * docs/invitation-consent-and-delivery.md.
 */

export async function fetchContext(): Promise<Ctx> {
  const scope = getOfflineScope();
  const userId = scope?.userId ?? null;
  return cachedRead({
    // Context precedes organization choice, so it is scoped to the user
    // alone (NO_ORG); it contains memberships, never another user's data.
    scope: scope ? { userId: scope.userId, orgId: NO_ORG } : null,
    name: "context",
    ttlMs: TTL.context,
    load: async (signal) => {
      const ctx = unwrap(await db.rpc("my_context").abortSignal(signal)) as Ctx;
      // Fresh server truth: cached reads of organizations this user is
      // no longer an active member of are purged now, not served until
      // their TTL. Best effort — a purge failure must not block sign-in.
      const activeOrgIds = ctx.memberships
        .filter((m) => m.status === "active")
        .map((m) => m.organization_id);
      await purgeRemovedOrgCache(ctx.user_id, activeOrgIds).catch(() => []);
      return ctx;
    },
    // Identity is verified on the payload itself: a context fetched
    // under a session that changed mid-read belongs to the new user and
    // must never be cached — or returned — as the previous user's.
    validate: (ctx) => userId === null || ctx.user_id === userId,
    // Platform permissions are not used by any Expo screen and are not
    // kept on the device; the fresh return value is untouched.
    serialize: (ctx) => ({ ...ctx, platform_permissions: [] }),
  });
}

/**
 * The active organization's name from the local context cache only —
 * no network, so the opening mosaic can assemble the school's name
 * offline right after sign-in. Scoped to the signed-in user and
 * identity-checked on the payload; null before sign-in, when nothing
 * is cached for this user, or when no membership is active, so a
 * previous user's school never shows on a shared device.
 */
export async function cachedOrganizationName(locale: "ar" | "en"): Promise<string | null> {
  const scope = getOfflineScope();
  if (!scope) return null;
  const ctx = await peekCachedValue<Ctx>({ userId: scope.userId, orgId: NO_ORG }, "context");
  if (!ctx || ctx.user_id !== scope.userId) return null;
  const active = ctx.memberships.find((m) => m.status === "active");
  if (!active) return null;
  return locale === "ar" ? active.name : (active.name_en ?? active.name);
}

export async function fetchPermissions(orgId: string): Promise<PermRow[]> {
  return cachedRead({
    scope: scopeFor(orgId),
    name: "permissions",
    ttlMs: TTL.permissions,
    load: async (signal) =>
      unwrap(await db.rpc("my_permissions", { _org: orgId }).abortSignal(signal)) as PermRow[],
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

export async function fetchSections(
  orgId: string,
  onCached?: InstantPaint<Section[]>,
): Promise<Section[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "sections",
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    load: (signal) =>
      fetchAllPages<Section>((from, to) =>
        db
          .from("class_sections")
          .select("id,branch_id,academic_year_id,homeroom_staff_id,name,code,status")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("code")
          .order("id")
          .range(from, to)
          .abortSignal(signal),
      ),
  });
}

export async function fetchTerms(orgId: string, onCached?: InstantPaint<Term[]>): Promise<Term[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "terms",
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    load: (signal) =>
      fetchAllPages<Term>((from, to) =>
        db
          .from("academic_terms")
          .select("id,academic_year_id,name,status")
          .eq("organization_id", orgId)
          .order("sort_order")
          .order("id")
          .range(from, to)
          .abortSignal(signal),
      ),
  });
}

export async function fetchSubjects(
  orgId: string,
  onCached?: InstantPaint<Subject[]>,
): Promise<Subject[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "subjects",
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    load: (signal) =>
      fetchAllPages<Subject>((from, to) =>
        db
          .from("subjects")
          .select("id,name,name_en,code")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("code")
          .order("id")
          .range(from, to)
          .abortSignal(signal),
      ),
  });
}

/**
 * Student display names for exactly the students on screen — never the
 * whole organization's roster. Callers pass the ids they are about to
 * render (register records, result rows, invoice rows); persons are
 * then fetched by those students' person ids only. Display names only:
 * never national id or birth date on mobile.
 */
export async function fetchStudentNames(
  orgId: string,
  studentIds: readonly string[],
  onCached?: InstantPaint<Map<string, string>>,
): Promise<Map<string, string>> {
  assertReadScope(orgId);
  const ids = [...new Set(studentIds)].sort();
  if (ids.length === 0) return new Map();
  return cachedRead<Map<string, string>, [string, string][]>({
    scope: scopeFor(orgId),
    // Opaque cache name: the id set itself never lands in a storage key.
    name: `student-names:${sha256Hex(ids.join(",")).slice(0, 32)}`,
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    serialize: (names) => [...names.entries()],
    deserialize: (entries) => new Map(entries),
    load: async (signal) => {
      const students: { id: string; person_id: string }[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        students.push(
          ...(await fetchAllPages<{ id: string; person_id: string }>((from, to) =>
            db
              .from("students")
              .select("id,person_id")
              .eq("organization_id", orgId)
              .in("id", chunk)
              .order("id")
              .range(from, to)
              .abortSignal(signal),
          )),
        );
      }
      const personIds = [...new Set(students.map((row) => row.person_id))];
      const persons: { id: string; full_name: string }[] = [];
      for (let i = 0; i < personIds.length; i += 100) {
        const chunk = personIds.slice(i, i + 100);
        persons.push(
          ...(await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
            db
              .from("persons")
              .select("id,full_name")
              .eq("organization_id", orgId)
              .in("id", chunk)
              .order("id")
              .range(from, to)
              .abortSignal(signal),
          )),
        );
      }
      const byPerson = new Map(persons.map((person) => [person.id, person.full_name]));
      return new Map(
        students.map((student) => [
          student.id,
          byPerson.get(student.person_id) ?? student.id.slice(0, 8),
        ]),
      );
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

async function openRegisterRemote(
  orgId: string,
  sectionId: string,
  date: string,
  signal: AbortSignal,
) {
  const sessionId = unwrap(
    await db
      .rpc("open_attendance_session", {
        _org: orgId,
        _section: sectionId,
        _date: date,
        _type: "daily",
        // _period/_subject/_teacher default to null in SQL; omitting them
        // is the same call the generated types describe.
      })
      .abortSignal(signal),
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
      .range(from, to)
      .abortSignal(signal),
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
      .eq("id", sessionId)
      .abortSignal(signal),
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
  assertReadScope(orgId);
  const scope = scopeFor(orgId);
  const name = `register:${sectionId}:${date}`;
  const meta = await cachedReadMeta({
    scope,
    name,
    ttlMs: TTL.register,
    load: (signal) => openRegisterRemote(orgId, sectionId, date, signal),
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

async function saveRegisterRemote(
  sessionId: string,
  marks: readonly Mark[],
  signal: AbortSignal,
): Promise<number> {
  return unwrap(
    await db
      .rpc("save_attendance", {
        _session: sessionId,
        _marks: marks
          .filter((m) => m.status !== null)
          .map((m) => ({
            student_id: m.studentId,
            status: m.status,
            minutes_late: m.status === "late" ? Number(m.minutesLate) : null,
            note: null,
          })),
      })
      .abortSignal(signal),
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
    (signal) => saveRegisterRemote(sessionId, snapshot, signal),
    scope,
  );
  await patchRegisterMarks(sessionId, snapshot);
  return { queued: outcome.queued, saved: outcome.value ?? 0 };
}

async function closeRegisterRemote(sessionId: string, signal: AbortSignal): Promise<void> {
  unwrap(await db.rpc("close_attendance_session", { _session: sessionId }).abortSignal(signal));
}

/** Close now, or queue the close behind any queued save. */
export async function closeRegister(
  orgId: string,
  sessionId: string,
): Promise<{ queued: boolean }> {
  const scope = assertOrgScope(orgId);
  const outcome = await writeOrQueue(
    { kind: "closeRegister", sessionId },
    (signal) => closeRegisterRemote(sessionId, signal),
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
    await withTimeoutSignal(
      (signal) => saveRegisterRemote(sessionId, snapshot, signal),
      WRITE_TIMEOUT_MS,
    );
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
    await withTimeoutSignal((signal) => closeRegisterRemote(sessionId, signal), WRITE_TIMEOUT_MS);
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

export async function fetchTimetable(
  orgId: string,
  termId: string,
  onCached?: InstantPaint<TimetableEntry[]>,
): Promise<TimetableEntry[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: `timetable:${termId}`,
    onCached: instant(onCached),
    ttlMs: TTL.timetable,
    load: (signal) =>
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
          .range(from, to)
          .abortSignal(signal),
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
  onCached?: InstantPaint<GradeResultRow[]>,
): Promise<GradeResultRow[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: `results:${sectionId}:${termId}`,
    onCached: instant(onCached),
    ttlMs: TTL.results,
    load: async (signal) => {
      // Set-returning RPC: page past the PostgREST 1000-row cap over the
      // group-by key (student_id, subject_id), same contract as the web.
      const rows = await fetchAllPages<GradeResultRow>((from, to) =>
        db
          .rpc("grade_results", { _org: orgId, _section: sectionId, _term: termId })
          .order("student_id", { ascending: true })
          .order("subject_id", { ascending: true })
          .range(from, to)
          .abortSignal(signal),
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
  // What the notification is about, when the server names it
  // (my_notifications already returns these; older cached rows may
  // lack them). Used only to open the right place on tap — the
  // destination screen re-checks permission/link server-side.
  entity_type?: string | null;
  entity_id?: string | null;
  link_path?: string | null;
};

export async function fetchNotifications(
  orgId: string,
  onCached?: InstantPaint<AppNotification[]>,
): Promise<AppNotification[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "notifications",
    onCached: instant(onCached),
    ttlMs: TTL.notifications,
    load: async (signal) =>
      unwrap(
        await db
          .rpc("my_notifications", { _org: orgId, _filter: "all", _limit: 100, _offset: 0 })
          .abortSignal(signal),
      ) as AppNotification[],
  });
}

export async function fetchUnreadCount(
  orgId: string,
  onCached?: InstantPaint<number>,
): Promise<number> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "unread-count",
    onCached: instant(onCached),
    ttlMs: TTL.unread,
    freshMs: FRESH.unread,
    load: async (signal) =>
      Number(
        unwrap(await db.rpc("my_unread_notifications", { _org: orgId }).abortSignal(signal)) ?? 0,
      ),
  });
}

async function setNotificationStateRemote(
  id: string,
  read: boolean | null,
  archived: boolean | null,
  signal: AbortSignal,
): Promise<void> {
  // _read/_archived are nullable in SQL (null = leave unchanged); the
  // generated Args mark them required booleans. Honest shape here, one
  // cast at the rpc boundary for that generator gap.
  type GeneratedArgs = Database["public"]["Functions"]["set_notification_state"]["Args"];
  const args: Omit<GeneratedArgs, "_read" | "_archived"> & {
    _read: boolean | null;
    _archived: boolean | null;
  } = { _notification: id, _read: read, _archived: archived };
  unwrap(await db.rpc("set_notification_state", args as GeneratedArgs).abortSignal(signal));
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
    (signal) => setNotificationStateRemote(id, read, archived, signal),
    scope,
  );
  return { queued: outcome.queued };
}

/**
 * Mark read exactly the notifications that existed at the user's
 * action (`cutoffAt`), one by one. The server RPC marks everything
 * visible at replay time, so a queued mark-all would swallow
 * notifications that arrived while it sat in the queue; the cutoff
 * path never does. A notification created just before the action but
 * timestamped by a server clock ahead of the device may be missed and
 * stays visibly unread — the safe direction. Unread paging is bounded
 * by the RPC offset cap (10,000); beyond that the remainder stays
 * unread and visible rather than being silently claimed.
 */
async function markAllReadRemote(
  orgId: string,
  cutoffAt: number,
  signal: AbortSignal,
): Promise<number> {
  const ids: string[] = [];
  for (let offset = 0; offset <= 10_000; offset += 200) {
    const page = unwrap(
      await db
        .rpc("my_notifications", {
          _org: orgId,
          _filter: "unread",
          _limit: 200,
          _offset: offset,
        })
        .abortSignal(signal),
    ) as AppNotification[];
    for (const row of page) {
      if (Date.parse(row.created_at) <= cutoffAt) ids.push(row.id);
    }
    if (page.length < 200) break;
  }
  for (const id of ids) {
    await setNotificationStateRemote(id, true, null, signal);
  }
  return ids.length;
}

/** Apply now, or queue durably (with its cutoff) when the network fails. */
export async function markAllRead(orgId: string): Promise<{ queued: boolean; count: number }> {
  // A write for an organization that is no longer current is refused,
  // never sent or queued under the wrong scope.
  const scope = assertOrgScope(orgId);
  const cutoffAt = Date.now();
  const outcome = await writeOrQueue(
    { kind: "markAllRead", cutoffAt },
    (signal) => markAllReadRemote(orgId, cutoffAt, signal),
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
  assertReadScope(orgId);
  // Search is not cached (results must be current), but it still gets
  // the weak-connection deadline and feeds the connectivity indicator.
  try {
    const boundedQuery = query.trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
    const hits = await withTimeoutSignal(
      async (signal) =>
        unwrap(
          await db
            .rpc("global_search", { _org: orgId, _q: boundedQuery, _limit: 30 })
            .abortSignal(signal),
        ) as SearchHit[],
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

export async function fetchInvoices(
  orgId: string,
  onCached?: InstantPaint<Invoice[]>,
): Promise<Invoice[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "invoices",
    onCached: instant(onCached),
    ttlMs: TTL.invoices,
    load: async (signal) => {
      const rows = await fetchAllPages<Invoice>((from, to) =>
        db
          .from("student_invoices")
          .select(
            "id,student_id,invoice_number,status,currency_code,total,paid_total,balance,due_date",
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
          .abortSignal(signal),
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
export async function fetchBranches(
  orgId: string,
  onCached?: InstantPaint<Branch[]>,
): Promise<Branch[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "branches",
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    load: (signal) =>
      fetchAllPages<Branch>((from, to) =>
        db
          .from("branches")
          .select("id,name")
          .eq("organization_id", orgId)
          .order("name")
          .order("id")
          .range(from, to)
          .abortSignal(signal),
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
export async function fetchTeachers(
  orgId: string,
  onCached?: InstantPaint<Teacher[]>,
): Promise<Teacher[]> {
  assertReadScope(orgId);
  return cachedRead({
    scope: scopeFor(orgId),
    name: "teachers",
    onCached: instant(onCached),
    ttlMs: TTL.reference,
    freshMs: FRESH.reference,
    load: async (signal) => {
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
          .range(from, to)
          .abortSignal(signal),
      );
      // Names only for the staff rows above — never every person in
      // the organization (students, parents) for a teacher picker.
      const personIds = [...new Set(staff.map((row) => row.person_id))];
      const persons: { id: string; full_name: string }[] = [];
      for (let i = 0; i < personIds.length; i += 100) {
        const chunk = personIds.slice(i, i + 100);
        persons.push(
          ...(await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
            db
              .from("persons")
              .select("id,full_name")
              .eq("organization_id", orgId)
              .in("id", chunk)
              .order("id")
              .range(from, to)
              .abortSignal(signal),
          )),
        );
      }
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

export type RestrictedScreen = "invoices" | "results" | "timetable" | "attendance";

/**
 * Pentest3-5 follow-up: a restricted screen shown the denied state
 * purges its own cached reads for the current user+organization, so
 * data cached while the permission held does not outlive a revocation
 * on the device. Only the screen-specific payloads go — shared
 * reference entries (terms/sections/subjects/branches, also loaded by
 * the unrestricted home screen) stay. The two shared sensitive
 * entries are the caller's call, from the permissions it can see:
 * `studentNames` only when no name-showing permission remains
 * (finance.view / grades.view / attendance.view / attendance.record),
 * `teachers` only when staff.view is gone too — purging either while
 * another permitted screen still needs it offline would be pure loss.
 * Queued writes are never touched (see purgeCachedEntries).
 */
export async function purgeRestrictedScreenCache(
  orgId: string,
  screen: RestrictedScreen,
  shared: { studentNames: boolean; teachers?: boolean },
): Promise<number> {
  const exact: string[] = [];
  const prefixes: string[] = [];
  switch (screen) {
    case "invoices":
      exact.push("invoices");
      break;
    case "results":
      prefixes.push("results:");
      break;
    case "timetable":
      prefixes.push("timetable:");
      if (shared.teachers) exact.push("teachers");
      break;
    case "attendance":
      prefixes.push("register:");
      // The in-memory register keys point at purged entries now; drop
      // them so a later patch cannot even attempt the old register.
      for (const [sessionId, key] of registerCacheKeys) {
        if (key.scope.orgId === orgId && key.scope.userId === getOfflineScope()?.userId) {
          registerCacheKeys.delete(sessionId);
        }
      }
      break;
  }
  if (shared.studentNames) {
    // Current names are cached per id-set as `student-names:<hash>`;
    // the bare name is the pre-hash entry older builds may have left.
    exact.push("student-names");
    prefixes.push("student-names:");
  }
  return purgeCachedEntries(orgId, exact, prefixes);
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
      await withTimeoutSignal(
        (signal) => saveRegisterRemote(payload.sessionId, payload.marks, signal),
        WRITE_TIMEOUT_MS,
      );
      break;
    case "closeRegister":
      await withTimeoutSignal(
        (signal) => closeRegisterRemote(payload.sessionId, signal),
        WRITE_TIMEOUT_MS,
      );
      break;
    case "setNotificationState":
      await withTimeoutSignal(
        (signal) =>
          setNotificationStateRemote(
            payload.notificationId,
            payload.read,
            payload.archived,
            signal,
          ),
        WRITE_TIMEOUT_MS,
      );
      break;
    case "markAllRead":
      await withTimeoutSignal(
        (signal) => markAllReadRemote(op.orgId, payload.cutoffAt ?? op.createdAt, signal),
        WRITE_TIMEOUT_MS,
      );
      break;
    default:
      // Unreachable: stored operations are fully validated on load and
      // unknown kinds are quarantined, never executed.
      throw new Error("Unknown queued operation kind");
  }
  assertOfflineScope(owner);
});
