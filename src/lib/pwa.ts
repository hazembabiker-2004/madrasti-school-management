import { useCallback, useEffect, useState } from "react";

/**
 * PWA plumbing for the public pages: service-worker registration and the
 * browser install prompt. The worker itself (public/sw.js) caches only
 * static assets; it never stores pages, data, /api or Supabase traffic.
 */

/**
 * Register /sw.js, but only where a service worker can and should run:
 * a production build served over HTTPS (or localhost for a local
 * production preview). Registration failure is ignored silently — the
 * app must work exactly the same without the worker.
 */
export function registerServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;
  const { protocol, hostname } = window.location;
  const secure = protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1";
  if (!secure) return;
  try {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Offline support is an enhancement; a failed registration is not
      // an error the user can act on.
    });
  } catch {
    // Same reasoning as above: never let registration break the app.
  }
}

/** The Chromium install-prompt event; not in the standard DOM lib yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return "prompt" in event && "userChoice" in event;
}

/**
 * Capture `beforeinstallprompt` so the download page can offer a real
 * install button when the browser says the app is installable. When the
 * event never fires (already installed, unsupported browser, criteria
 * unmet) `canInstall` stays false and the page shows manual steps only.
 */
export function useInstallPrompt(): {
  canInstall: boolean;
  promptInstall: () => Promise<void>;
} {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      if (!isInstallPromptEvent(event)) return;
      event.preventDefault();
      setDeferred(event);
    };
    const onAppInstalled = () => setDeferred(null);
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferred) return;
    setDeferred(null);
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } catch {
      // The browser withdrew the prompt; the manual steps still apply.
    }
  }, [deferred]);

  return { canInstall: deferred !== null, promptInstall };
}
