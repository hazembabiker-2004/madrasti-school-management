// Password-change orchestration, extracted pure for unit tests.
//
// Two entry modes:
// - "link": the session was just created by a single-use PKCE code /
//   token_hash invite-or-recovery link. That link is the
//   reauthentication; no current password exists to ask for.
// - "current": an already signed-in user changing their password.
//   The current password is required and verified by signing in with
//   it again (reauthentication) before the update, and it is also
//   passed as current_password so a server enforcing
//   GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD accepts
//   the change. A stolen unlocked session alone cannot rotate the
//   password and lock the owner out.
//
// Captcha (pentest4, wave333 مفتاح العتمة #4): the "current" mode
// reauthentication is a real sign-in, so when Captcha is enabled on
// the Supabase server it is rejected without a solved token -- the
// change would fail permanently. The caller passes the one-time
// token exactly like login/reset; absent token (Captcha off) keeps
// the call byte-for-byte the pre-Captcha shape. "link" mode performs
// no sign-in (updateUser is not Captcha-gated), so no token is used.
//
// In both modes a successful change revokes every OTHER session
// (signOut scope "others"): recovery/change is exactly the moment a
// possibly-compromised session elsewhere must die, while this
// device stays signed in. If revocation fails the result reports it
// distinctly -- the password did change, but other sessions may
// still be alive and the UI must not claim otherwise.

export type PasswordAuth = {
  signInWithPassword(args: {
    email: string;
    password: string;
    options?: { captchaToken: string };
  }): Promise<{
    data: { user: { id: string } | null };
    error: unknown;
  }>;
  updateUser(args: { password: string; current_password?: string }): Promise<{
    data: { user: { id: string } | null };
    error: unknown;
  }>;
  signOut(args: { scope: "others" | "local" }): Promise<{ error: unknown }>;
};

export type PasswordChangeResult =
  | { ok: true; userId: string }
  | { ok: false; stage: "reauth" | "update" }
  | { ok: false; stage: "revoke-others"; userId: string };

export async function changePassword(args: {
  auth: PasswordAuth;
  mode: "link" | "current";
  /** Signed-in account the change must belong to. */
  userId: string;
  email: string | null;
  currentPassword?: string;
  newPassword: string;
  /** One-time solved Captcha token for the reauthentication sign-in. */
  captchaToken?: string | null;
}): Promise<PasswordChangeResult> {
  const { auth, mode, userId, email, currentPassword, newPassword, captchaToken } = args;
  if (mode === "current") {
    if (!email || !currentPassword) return { ok: false, stage: "reauth" };
    const reauth = await auth
      .signInWithPassword({
        email,
        password: currentPassword,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      })
      .catch(() => null);
    if (!reauth || reauth.error || reauth.data.user?.id !== userId) {
      return { ok: false, stage: "reauth" };
    }
  }
  const updated = await auth
    .updateUser(
      mode === "current"
        ? { password: newPassword, current_password: currentPassword }
        : { password: newPassword },
    )
    .catch(() => null);
  if (!updated || updated.error || !updated.data.user || updated.data.user.id !== userId) {
    return { ok: false, stage: "update" };
  }
  const revoked = await auth.signOut({ scope: "others" }).catch(() => null);
  if (!revoked || revoked.error) return { ok: false, stage: "revoke-others", userId };
  return { ok: true, userId };
}
