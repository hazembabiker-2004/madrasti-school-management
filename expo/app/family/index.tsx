import { Redirect, useLocalSearchParams } from "expo-router";

import { isFamilySection } from "@/lib/madrasti/family";

/**
 * Verified-link entry https://madrasti-azure.vercel.app/family
 * (App Links / Universal Links): lands on «أبنائي»/«صفحتي», keeping
 * the aimed section for the one-child/student direct open.
 */
export default function FamilyIndexScreen() {
  const params = useLocalSearchParams<{ section?: string }>();
  const section = isFamilySection(params.section) ? params.section : null;
  return (
    <Redirect href={section ? { pathname: "/(tabs)/me", params: { section } } : "/(tabs)/me"} />
  );
}
