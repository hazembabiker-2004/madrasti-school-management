import { Redirect, router } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import { DaftarMascot } from "@/components/madrasti/mosaic-welcome";
import {
  Btn,
  Card,
  Chip,
  Field,
  IconBadge,
  rtl,
  Screen,
  SectionTitle,
  StateView,
  StatusChip,
  useMadrastiStyles,
  type ChipTone,
  type GlyphKind,
} from "@/components/madrasti/ui";
import { globalSearch, type SearchHit } from "@/lib/madrasti/api";
import { searchArabic, searchQueryVariants } from "@/lib/madrasti/arabic-search";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { MAX_SEARCH_QUERY_LENGTH, stripBidiControls } from "@/lib/madrasti/logic";
import { canSearch, persona } from "@/lib/madrasti/roles";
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
  const { ready, session, org, locale, perms, identityKey } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // Query and hits belong to one user+organization (wave335 Expo-1):
  // clear both on any identity change, during render, so the previous
  // user's results never paint under the new session — including a
  // switch inside the same organization.
  const [stateIdentity, setStateIdentity] = useState(identityKey);
  if (stateIdentity !== identityKey) {
    setStateIdentity(identityKey);
    setQuery("");
    setHits([]);
    setError(false);
    setLoading(false);
  }

  const searchable = canSearch(perms);
  useEffect(() => {
    if (!orgId || !searchable || query.trim().length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(false);
    const timer = setTimeout(() => {
      // Forgiving Arabic (audit item 8): the server matches raw
      // ilike, so «احمد» alone never returns «أحمد». Ask for the
      // typed query plus its hamza/teh spellings, merge, then
      // re-rank client-side and drop anything that does not truly
      // match what was typed. Every variant goes through the same
      // permission-filtered server search.
      const typed = query.trim();
      const variants = searchQueryVariants(typed);
      Promise.allSettled(variants.map((variant) => globalSearch(orgId, variant)))
        .then((outcomes) => {
          if (!alive) return;
          const merged = new Map<string, SearchHit>();
          let anyOk = false;
          for (const outcome of outcomes) {
            if (outcome.status !== "fulfilled") continue;
            anyOk = true;
            for (const hit of outcome.value) {
              const key = `${hit.kind}-${hit.id}`;
              if (!merged.has(key)) merged.set(key, hit);
            }
          }
          if (!anyOk) {
            setError(true);
            return;
          }
          setHits(
            searchArabic([...merged.values()], typed, (hit) => [
              { text: hit.title, weight: 2 },
              hit.subtitle,
            ]).map((result) => result.item),
          );
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [orgId, query, identityKey, searchable]);

  // Deep-linked while signed out: go to login, search nothing. Search
  // hits are display-only here; their link_path is never navigated to,
  // so a hit cannot deep-link state into another organization.
  if (ready && !session) return <Redirect href="/login" />;
  // Role-shaped navigation (audit gap 1): search only returns rows a
  // staff permission allows, so a student/guardian deep link lands on
  // this honest state and no query is sent. The server filter stays
  // the authority either way.
  if (!searchable) {
    return (
      <Screen locale={locale} title={t(locale, "search")}>
        <StateView locale={locale} kind="denied" message={t(locale, "searchUnavailable")} />
        <Btn label={t(locale, "notFoundHome")} onPress={() => router.replace("/(tabs)")} />
      </Screen>
    );
  }
  return (
    <Screen locale={locale} title={t(locale, "search")}>
      <DaftarHelp screen="search" locale={locale} persona={persona(perms)} error={error} />
      <Field
        label={t(locale, "searchHint")}
        value={query}
        onChangeText={(value) => setQuery(value.slice(0, MAX_SEARCH_QUERY_LENGTH))}
        maxLength={MAX_SEARCH_QUERY_LENGTH}
        locale={locale}
      />
      <View style={[dir.row, styles.rowWrap]}>
        {["all", "student", "staff", "section"].map((kind) => (
          <Chip
            key={kind}
            label={
              kind === "all" ? t(locale, "all") : t(locale, KIND_KEYS[kind] ?? "searchKindPage")
            }
            selected={kindFilter === kind}
            onPress={() => setKindFilter(kind)}
          />
        ))}
      </View>
      {query.trim().length < 2 ? (
        <View style={{ alignItems: "center", gap: 8, paddingVertical: 16 }}>
          <DaftarMascot size={96} pose="search" />
          <StateView locale={locale} kind="empty" message={t(locale, "searchShort")} />
        </View>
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
      {hits.length > 0 ? (
        <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
          <SectionTitle>{t(locale, "searchResults")}</SectionTitle>
          <StatusChip label={String(hits.length)} tone="green" icon="search" />
        </View>
      ) : null}
      {hits
        .filter((hit) => kindFilter === "all" || hit.kind === kindFilter)
        .map((hit) => {
          const meta: Record<string, { icon: GlyphKind; tone: ChipTone }> = {
            student: { icon: "people", tone: "green" },
            staff: { icon: "people", tone: "amber" },
            section: { icon: "people", tone: "blue" },
            branch: { icon: "home", tone: "lavender" },
            organization: { icon: "home", tone: "green" },
            page: { icon: "book", tone: "sand" },
          };
          const m = meta[hit.kind] ?? { icon: "search" as GlyphKind, tone: "sand" as ChipTone };
          return (
            <Card key={`${hit.kind}-${hit.id}`}>
              <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
                <IconBadge kind={m.icon} tone={m.tone} size={48} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[styles.strong, dir.align]}>{stripBidiControls(hit.title)}</Text>
                  {hit.subtitle ? (
                    <Text style={[styles.muted, dir.align]}>{stripBidiControls(hit.subtitle)}</Text>
                  ) : null}
                </View>
                <StatusChip
                  label={t(locale, KIND_KEYS[hit.kind] ?? "searchKindPage")}
                  tone={m.tone}
                />
                <Text style={styles.strong}>{dir.marginEdge === "right" ? "‹" : "›"}</Text>
              </View>
            </Card>
          );
        })}
    </Screen>
  );
}
