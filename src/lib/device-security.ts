/**
 * Device-level session hygiene for shared computers (school offices):
 *
 * - Shared-device mode is an explicit opt-in on the sign-in form. While
 *   it is on, the Supabase session rests in sessionStorage (gone when
 *   the tab/browser closes) instead of localStorage, and the offline
 *   read cache is capped to minutes (see src/lib/offline.ts). The flag
 *   itself is not sensitive and stays in localStorage so the choice
 *   survives to the next sign-in on the same machine.
 * - Signing out always removes the remembered organization
 *   (`madrasti.org`) and any Supabase auth bytes from BOTH storages,
 *   even when the network sign-out fails: the next person on this
 *   device must not inherit the previous person's org selection or a
 *   resurrectable session.
 * - Toggling shared-device mode (either direction) likewise destroys
 *   any auth bytes in BOTH storages, and the auth adapter sweeps the
 *   non-selected ("dormant") store when it is created, written to, or
 *   removed from. Without that, a session left in localStorage while
 *   shared mode was on (or in sessionStorage while it was off) would
 *   silently revive the moment the flag flipped back — the previous
 *   person on a shared school-office machine signing back in as
 *   themselves without a password.
 * - Credential parameters are scrubbed from the URL on every route
 *   except the one legitimate landing page (/set-password, which
 *   parses and scrubs its own link): see scrubCredentialUrlAnyPath.
 *   The scrub runs three times over (pentest5): a synchronous boot
 *   script in the document head (before the bundle, so a failed or
 *   offline load still cleans the address bar), the root route
 *   effect on navigation, and the server/offline error pages. The
 *   boot script stashes the set-password link and the captcha state
 *   in page memory only, so scrubbing first never eats them.
 */

export const SHARED_DEVICE_KEY = "madrasti.sharedDevice";
export const CURRENT_ORG_KEY = "madrasti.org";
/** Fired after the remembered organization is cleared in this tab. */
export const CURRENT_ORG_CLEARED_EVENT = "madrasti:current-org-cleared";

function safeStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const storage = window[kind];
    storage.getItem("__madrasti_storage_probe__");
    return storage;
  } catch {
    return null;
  }
}

export function isSharedDevice(): boolean {
  try {
    return safeStorage("localStorage")?.getItem(SHARED_DEVICE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSharedDevice(shared: boolean): void {
  // The toggle lives on the sign-in form, so any session already on
  // this device belongs to whoever was here before. Flipping the
  // flag in either direction must destroy auth bytes in BOTH stores:
  // clearing only the newly selected store would leave the other
  // store's session dormant, ready to revive on the next flip.
  // Re-asserting the current value still sweeps the dormant store.
  // (Trade-off: a PKCE verifier stored before the toggle dies with
  // the session bytes, so a recovery link requested before toggling
  // must be re-requested — never a reason to keep a prior session.)
  if (shared !== isSharedDevice()) clearAuthStorage();
  try {
    const storage = safeStorage("localStorage");
    if (storage) {
      if (shared) storage.setItem(SHARED_DEVICE_KEY, "1");
      else storage.removeItem(SHARED_DEVICE_KEY);
    }
  } catch {
    // Blocked storage: the choice applies nowhere, sign-in still works.
  }
  clearDormantAuthStorage();
}

/**
 * Auth storage adapter whose backing store follows the shared-device
 * flag at call time, so toggling the checkbox on the sign-in form
 * takes effect for the session about to be created even if the
 * Supabase client was already constructed earlier in this page load.
 */
export function createAuthStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const backing = () =>
    safeStorage(isSharedDevice() ? "sessionStorage" : "localStorage") ?? undefined;
  // Client construction is the start of every page load's sign-in
  // state: whatever auth bytes sit in the non-selected store are a
  // previous mode's leftovers and must not outlive this load.
  clearDormantAuthStorage();
  return {
    getItem: (key) => {
      try {
        return backing()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        backing()?.setItem(key, value);
      } catch {
        // Quota/blocked storage: Supabase keeps the session in memory.
      }
      // A session/verifier about to be used from the selected store
      // must be the only copy on the device: sweep the dormant
      // store so its older session cannot revive on a later flip.
      // The selected store is untouched, so a live PKCE verifier
      // beside the session survives.
      clearDormantAuthStorage();
    },
    removeItem: (key) => {
      // Removal (sign-out, session expiry) applies to both stores:
      // deleting only the selected copy would strand the dormant
      // one for the next flag flip.
      for (const kind of ["localStorage", "sessionStorage"] as const) {
        try {
          safeStorage(kind)?.removeItem(key);
        } catch {
          // Best effort; clearAuthStorage below sweeps both stores.
        }
      }
    },
  };
}

/** Remove the remembered organization and tell the in-memory store. */
export function clearStoredOrganization(): void {
  try {
    safeStorage("localStorage")?.removeItem(CURRENT_ORG_KEY);
  } catch {
    // Best effort: the event below still resets the in-memory choice.
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(CURRENT_ORG_CLEARED_EVENT));
    }
  } catch {
    // No window (SSR/tests): nothing in memory to reset.
  }
}

/**
 * Sweep Supabase auth entries (`sb-<ref>-auth-token` and its PKCE
 * verifier siblings) from both storages. Sign-out's local fallback
 * already removes the active store's copy; this catches the other
 * store after a shared-device toggle and any orphaned verifier.
 */
function sweepAuthStorage(kind: "localStorage" | "sessionStorage"): void {
  const storage = safeStorage(kind);
  if (!storage) return;
  try {
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && /^sb-[a-z0-9]+-auth-token/.test(key)) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  } catch {
    // Blocked storage cannot hold a session to leak.
  }
}

export function clearAuthStorage(): void {
  sweepAuthStorage("localStorage");
  sweepAuthStorage("sessionStorage");
}

/**
 * Sweep auth bytes from the store the shared-device flag does NOT
 * select. That store's session is dormant by definition — nothing
 * legitimate reads it while the flag points elsewhere — so removing
 * it can only destroy a previous person's leftovers, never the
 * current session or its PKCE verifier (both live in the selected
 * store). Residual, stated honestly: flipping the flag by writing
 * localStorage directly, bypassing setSharedDevice, is same-origin
 * storage access; whoever can do that can read the session bytes
 * themselves, so no adapter rule can distinguish it from the user
 * choosing the other mode.
 */
export function clearDormantAuthStorage(): void {
  sweepAuthStorage(isSharedDevice() ? "localStorage" : "sessionStorage");
}

/**
 * Credential-shaped URL parameters: the auth-flow scrub list plus
 * the OAuth provider tokens Supabase can append to a fragment.
 * Keep in sync with SCRUB_PARAMS in src/lib/auth-flow.ts.
 */
const CREDENTIAL_URL_PARAMS = [
  "access_token",
  "refresh_token",
  "provider_token",
  "provider_refresh_token",
  "code",
  "token_hash",
  "token",
  "otp",
  "nonce",
  "state",
  "error",
  "error_code",
  "error_description",
] as const;

/**
 * The one legitimate credential landing page. parseSetPasswordLink
 * (src/lib/auth-flow.ts) accepts PKCE `code` / `token_hash` links
 * only on exactly this pathname and the page replaceState-scrubs
 * itself immediately after parsing, so the global scrub must not
 * eat the credential before that page can consume it. Every other
 * pathname — including a trailing-slash lookalike the parser would
 * reject anyway — is scrubbed.
 */
const CREDENTIAL_LANDING_PATH = "/set-password";

/**
 * The captcha landing page legitimately carries the app's one-time
 * `state` (pentest3 #9). The boot script below stashes it in page
 * memory and scrubs the URL before the bundle loads; the root-effect
 * scrub spares `state` here only as a fallback for a client-side
 * navigation the boot script never saw, and the page scrubs it
 * itself on mount. Every other credential parameter is scrubbed on
 * /captcha like anywhere else.
 */
const CAPTCHA_LANDING_PATH = "/captcha";

/**
 * Returns the cleaned path+query+fragment to replaceState with when
 * a URL carries credential parameters on any route other than
 * /set-password, or null when there is nothing to scrub. A recovery
 * or invite link pasted, misdirected, or redirected onto /, /org/…,
 * /dashboard or any future route would otherwise sit in the address
 * bar, browser history, and same-origin Referer headers. Benign
 * parameters and plain fragment anchors survive; the link `type`
 * goes with its credential. Note the honest limit: a credential in
 * the query has already reached server/CDN logs before this runs —
 * scrubbing protects the address bar, history and Referer, it
 * cannot un-send the request. Fragment credentials never leave the
 * browser, so for those the scrub is complete.
 */
export function credentialScrubbedUrlAnyPath(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.pathname === CREDENTIAL_LANDING_PATH) return null;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const params =
    parsed.pathname === CAPTCHA_LANDING_PATH
      ? CREDENTIAL_URL_PARAMS.filter((name) => name !== "state")
      : CREDENTIAL_URL_PARAMS;
  const hadCredential = params.some((name) => parsed.searchParams.has(name) || fragment.has(name));
  if (!hadCredential) return null;
  for (const name of params) {
    parsed.searchParams.delete(name);
    fragment.delete(name);
  }
  parsed.searchParams.delete("type");
  fragment.delete("type");
  const query = parsed.searchParams.toString();
  const hash = fragment.toString();
  return `${parsed.pathname}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

/**
 * Scrub credential parameters from the current URL, whatever route
 * it is. Wired in the root route on mount and on every navigation,
 * so no page needs its own scrub call (the /login and /setup calls
 * in auth-flow remain as defence in depth).
 */
export function scrubCredentialUrlAnyPath(): void {
  if (typeof window === "undefined") return;
  const cleaned = credentialScrubbedUrlAnyPath(window.location.href);
  if (cleaned) window.history.replaceState(null, "", cleaned);
}

/**
 * Failure-path scrub (pentest5): the cleaned path+query+fragment for
 * a URL that is about to be shown on a dead-end page (SSR 500,
 * offline fallback), where no app code will run to consume a
 * credential. Unlike credentialScrubbedUrlAnyPath there are no
 * landing-page exceptions — a token_hash/code/state on an error page
 * is only exposure (address bar, history, screenshot, shared link),
 * so /set-password and /captcha are scrubbed here too. Returns null
 * when the URL carries nothing credential-shaped.
 */
export function credentialScrubbedUrlForFailure(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const hadCredential = CREDENTIAL_URL_PARAMS.some(
    (name) => parsed.searchParams.has(name) || fragment.has(name),
  );
  if (!hadCredential) return null;
  for (const name of CREDENTIAL_URL_PARAMS) {
    parsed.searchParams.delete(name);
    fragment.delete(name);
  }
  parsed.searchParams.delete("type");
  fragment.delete("type");
  const query = parsed.searchParams.toString();
  const hash = fragment.toString();
  return `${parsed.pathname}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

declare global {
  interface Window {
    /** Set-password link stashed by the boot script (page memory only). */
    __madrastiCredentialLink?: string;
    /** Captcha one-time state stashed by the boot script. */
    __madrastiCaptchaState?: string;
  }
}

/**
 * Synchronous pre-bundle credential scrub, inlined in the document
 * head (root shell, service-worker offline page). React effects run
 * only after the bundle loads and hydrates, so a failed chunk, an
 * offline navigation or an SSR error used to leave token_hash/code/
 * state sitting in the address bar and history. This runs before
 * first paint instead: on /set-password it stashes the link in page
 * memory for that page to consume and scrubs the URL; on /captcha it
 * stashes the one-time state likewise; everywhere else it deletes
 * every credential parameter. Keep the parameter list in sync with
 * CREDENTIAL_URL_PARAMS above (the list is interpolated from it)
 * and with the copy in public/sw.js.
 */
export const CREDENTIAL_SCRUB_BOOT_SCRIPT = `(function(){try{var P=${JSON.stringify(CREDENTIAL_URL_PARAMS)};var u=new URL(window.location.href);var f=new URLSearchParams(u.hash.replace(/^#/,""));var has=function(n){return u.searchParams.has(n)||f.has(n)};if(u.pathname==="/set-password"){if(P.some(has)){window.__madrastiCredentialLink=u.href;history.replaceState(null,"","/set-password")}return}if(u.pathname==="/captcha"){var st=u.searchParams.get("state");if(st)window.__madrastiCaptchaState=st}if(!P.some(has))return;P.forEach(function(n){u.searchParams.delete(n);f.delete(n)});u.searchParams.delete("type");f.delete("type");var q=u.searchParams.toString();var h=f.toString();history.replaceState(null,"",u.pathname+(q?"?"+q:"")+(h?"#"+h:""))}catch(e){}})();`;

/** Consume the boot-stashed set-password link, if any (read once). */
export function takeCredentialLink(): string | null {
  if (typeof window === "undefined") return null;
  const link = window.__madrastiCredentialLink ?? null;
  delete window.__madrastiCredentialLink;
  return link;
}

/** Consume the boot-stashed captcha state, if any (read once). */
export function takeCaptchaState(): string | null {
  if (typeof window === "undefined") return null;
  const state = window.__madrastiCaptchaState ?? null;
  delete window.__madrastiCaptchaState;
  return state;
}

export type SignOutResult = { error: unknown } | null | undefined;

export type FailSafeSignOutDeps = {
  /** Global sign-out (revokes every session server-side when online). */
  signOutGlobal: () => Promise<SignOutResult>;
  /** Local-only sign-out: drops this device's session without network. */
  signOutLocal: () => Promise<SignOutResult>;
  /** Purge device state: query cache, offline data, org, auth bytes. */
  clearLocalState: () => void | Promise<void>;
  /** Leave for the sign-in page. */
  navigateToLogin: () => void | Promise<void>;
};

/**
 * Sign-out that cannot strand a session on a shared device: local
 * state is purged first, a failed/thrown global sign-out (offline,
 * gateway error) falls back to a local sign-out, and navigation to
 * /login happens in a finally even if every network call failed.
 * Supabase documents exactly this fallback: global sign-out while
 * offline returns an error and keeps the user signed in.
 */
export async function signOutFailSafe(deps: FailSafeSignOutDeps): Promise<void> {
  try {
    await deps.clearLocalState();
  } catch {
    // Purging is best-effort per store; never block the sign-out itself.
  }
  try {
    const result = await deps.signOutGlobal();
    if (result?.error) throw result.error;
  } catch {
    try {
      await deps.signOutLocal();
    } catch {
      // Even the local fallback failed (blocked storage): the storage
      // sweep in clearLocalState already ran, and navigation below
      // still ends the visible session.
    }
  } finally {
    await deps.navigateToLogin();
  }
}
