import { Redirect } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

import { Card, Field, rtl, Screen, StateView, useMadrastiStyles } from "@/components/madrasti/ui";
import { globalSearch, type SearchHit } from "@/lib/madrasti/api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

const KIND_KEYS: Record<string, MessageKey> = {
  student: "searchKindStudent",
  staff: "searchKindStaff",
  section: "searchKindSection",
  branch: "searchKindBranch",
  organization: "searchKindOrganization",
  page: "searchKindPage",
};

export default function SearchScreen() {
  const { ready, session, org, locale } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // Query and hits belong to one organization: clear both on switch so
  // the previous organization's results never render under the new one.
  const orgRef = useRef(orgId);
  useEffect(() => {
    if (orgRef.current === orgId) return;
    orgRef.current = orgId;
    setQuery("");
    setHits([]);
    setError(false);
    setLoading(false);
  }, [orgId]);

  useEffect(() => {
    if (!orgId || query.trim().length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(false);
    const timer = setTimeout(() => {
      globalSearch(orgId, query.trim())
        .then((rows) => {
          if (alive) setHits(rows);
        })
        .catch(() => {
          if (alive) setError(true);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [orgId, query]);

  // Deep-linked while signed out: go to login, search nothing. Search
  // hits are display-only here; their link_path is never navigated to,
  // so a hit cannot deep-link state into another organization.
  if (ready && !session) return <Redirect href="/login" />;
  return (
    <Screen locale={locale} title={t(locale, "search")}>
      <Field
        label={t(locale, "searchHint")}
        value={query}
        onChangeText={setQuery}
        locale={locale}
      />
      {query.trim().length < 2 ? (
        <StateView locale={locale} kind="empty" message={t(locale, "searchShort")} />
      ) : null}
      {loading ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {error ? <StateView locale={locale} kind="error" /> : null}
      {!loading && query.trim().length >= 2 && hits.length === 0 && !error ? (
        <StateView locale={locale} kind="empty" />
      ) : null}
      {hits.map((hit) => (
        <Card key={`${hit.kind}-${hit.id}`}>
          <View style={[dir.row, { justifyContent: "space-between" }]}>
            <Text style={[styles.strong, dir.align]}>{hit.title}</Text>
            <Text style={styles.muted}>{t(locale, KIND_KEYS[hit.kind] ?? "searchKindPage")}</Text>
          </View>
          {hit.subtitle ? <Text style={[styles.muted, dir.align]}>{hit.subtitle}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}
