import { router } from "expo-router";
import { useEffect } from "react";

// Deep-link return route: the session is already persisted by the Supabase
// client, so this screen only steps back to the app gate.
export default function OAuthCallback() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, []);
  return null;
}
