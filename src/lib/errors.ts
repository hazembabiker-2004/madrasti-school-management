// Turns a backend failure into a translation key. Raw backend text is never shown to people.
const KNOWN = [
  "ALREADY_CLAIMED",
  "SETUP_NOT_CONFIGURED",
  "SETUP_EMAIL_MISMATCH",
  "EMAIL_NOT_CONFIRMED",
  "RESERVED_SLUG",
  "INVALID_EMAIL",
  "INVALID_LIMIT",
  "FEATURE_NOT_IN_PLAN",
  "FEATURE_UNAVAILABLE",
  "ROLE_IN_USE",
  "REGISTRATION_CODE_USED",
  "REGISTRATION_CODE_EXPIRED",
  "REGISTRATION_CODE_INVALID",
  "NOT_AUTHENTICATED",
  "BRANCH_REQUIRED",
  "CANNOT_CHANGE_SELF",
  "DEPARTMENT_REQUIRED",
  "IDENTIFIER_SPACE_EXHAUSTED",
  "IDENTIFIER_TAKEN",
  "INVALID_IDENTIFIER",
  "INVALID_PERIOD",
  "INVALID_SCOPE",
  "LAST_OWNER",
  "LIMIT_BRANCHES_REACHED",
  "LIMIT_USERS_REACHED",
  "MANUAL_NOT_ALLOWED",
  "MEMBER_EXISTS",
  "ROLE_EXCEEDS_AUTHORITY",
  "SCHEME_INACTIVE",
  "SCHEME_NOT_FOUND",
  "BRANCH_NOT_FOUND",
  "DEPARTMENT_NOT_FOUND",
  "PERSON_NOT_FOUND",
  "SUBSCRIPTION_REQUIRED",
  "PLAN_NOT_FOUND",
  "INVALID_STATUS",
  "PERMISSION_SCOPE_MISMATCH",
  "LIMIT_STUDENTS_REACHED",
  "SECTION_FULL",
  "SECTION_INACTIVE",
  "SECTION_NOT_FOUND",
  "SECTION_MISMATCH",
  "STUDENT_NOT_FOUND",
  "ACADEMIC_YEAR_NOT_FOUND",
  "TERM_OUTSIDE_YEAR",
  "TERM_YEAR_MISMATCH",
  "ENROLLMENT_BRANCH_MISMATCH",
  "INVALID_ENROLLMENT_TRANSITION",
  "INVALID_SESSION",
  "INVALID_SESSION_DATE",
  "SESSION_OUTSIDE_YEAR",
  "SESSION_NOT_FOUND",
  "SESSION_NOT_OPEN",
  "SESSION_NOT_CLOSED",
  "SESSION_STILL_OPEN",
  "SESSION_APPROVED",
  "ATTENDANCE_EMPTY",
  "ATTENDANCE_INCOMPLETE",
  "MINUTES_LATE_REQUIRED",
  "STUDENT_NOT_IN_SECTION",
  "SUBJECT_NOT_FOUND",
  "TEACHER_NOT_FOUND",
  "RECORD_NOT_FOUND",
  "CORRECTION_REASON_REQUIRED",
  "REOPEN_REASON_REQUIRED",
  "APPROVER_MUST_DIFFER",
  "CORRECTOR_MUST_DIFFER",
  "ATTENDANCE_NOT_EMPTY",
  "ACADEMIC_YEAR_INACTIVE",
  "INVALID_MARKS",
  "INVALID_NAME",
  "INVALID_BIRTH_DATE",
  "NOT_FOUND",
  "FORBIDDEN",
] as const;

export function errorKey(error: unknown): string {
  const e = (error ?? {}) as { message?: unknown; code?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  const code = typeof e.code === "string" ? e.code : "";
  for (const k of KNOWN) if (message.includes(k)) return `errors.${k}`;
  if (code === "23505") return "errors.duplicate";
  if (code === "42501" || /row-level security|permission denied/i.test(message))
    return "errors.FORBIDDEN";
  if (code === "23514" || code === "23502") return "errors.invalid";
  if (/invalid login credentials/i.test(message)) return "errors.badLogin";
  if (/already registered/i.test(message)) return "errors.emailTaken";
  if (/email not confirmed/i.test(message)) return "errors.emailNotConfirmed";
  if (/weak|pwned|password should/i.test(message)) return "errors.weakPassword";
  return "errors.generic";
}
