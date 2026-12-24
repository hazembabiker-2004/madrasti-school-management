import { Redirect } from "expo-router";
import { View } from "react-native";

import { StateView } from "@/components/madrasti/ui";
import { useSession } from "@/lib/madrasti/session";

export default function Gate() {
  const { ready, session, locale } = useSession();
  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: "center" }}>
        <StateView locale={locale} kind="loading" />
      </View>
    );
  }
  return <Redirect href={session ? "/(tabs)" : "/login"} />;
}
