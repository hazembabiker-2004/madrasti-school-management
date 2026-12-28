// دفتر in-context help note (audit item 19): an inline register-
// margin card, never a modal that traps the person. It appears by
// itself the first time a screen opens and once after repeated
// errors on that screen (help.ts rules), closes with «فهمت، إغلاق»,
// and «لا تُظهر المساعدة مجدداً» silences every automatic note on
// this device. The explicit «دفتر يشرح هذه الشاشة» button always
// reopens it by hand, so dismissing never locks anyone out.
//
// State is device-local screen keys/counts only (help.ts), stored
// through local-prefs (SecureStore native, local storage web) and
// removed by wipe-all. Tab screens stay mounted side by side, so
// the state lives in one shared in-memory store: closing help on
// one tab can never resurrect another tab's stale snapshot, and
// dismiss-forever silences every mounted screen at once. Until
// storage answers, nothing automatic renders -- no flash of help at
// someone who already dismissed it.

import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { DaftarMascot } from "./mosaic-welcome";
import { Btn, Card, fontFamily, rtl, Squiggle, useMadrastiColors, useMadrastiStyles } from "./ui";
import { HELP_STORAGE_KEY, scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import {
  closeHelp,
  dismissHelpForever,
  helpFor,
  helpTrigger,
  parseHelpState,
  recordHelpError,
  serializeHelpState,
  type HelpScreenKey,
  type HelpState,
  type HelpTrigger,
} from "@/lib/madrasti/help";
import { t } from "@/lib/madrasti/i18n";
import { readLocalPref, writeLocalPref } from "@/lib/madrasti/local-prefs";
import type { Locale } from "@/lib/madrasti/logic";
import type { Persona } from "@/lib/madrasti/roles";

// --- Shared store (one per app process) --------------------------------

let sharedState: HelpState | null = null;
let sharedLoad: Promise<HelpState> | null = null;
const listeners = new Set<(state: HelpState) => void>();

function loadSharedHelp(): Promise<HelpState> {
  if (sharedState) return Promise.resolve(sharedState);
  if (!sharedLoad) {
    sharedLoad = readLocalPref(HELP_STORAGE_KEY).then((raw) => {
      // A close/dismiss that raced the load already set sharedState;
      // the person's action now wins over the stored snapshot.
      if (!sharedState) sharedState = parseHelpState(raw);
      for (const listener of listeners) listener(sharedState);
      return sharedState;
    });
  }
  return sharedLoad;
}

function persistSharedHelp(next: HelpState) {
  sharedState = next;
  for (const listener of listeners) listener(next);
  void writeLocalPref(HELP_STORAGE_KEY, serializeHelpState(next));
}

export function DaftarHelp({
  screen,
  locale,
  persona,
  error = false,
}: {
  screen: HelpScreenKey;
  locale: Locale;
  persona: Persona;
  /** True while the screen is showing an error state. */
  error?: boolean;
}) {
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const { effective } = useComfort();
  // null = storage has not answered yet.
  const [state, setState] = useState<HelpState | null>(sharedState);
  const [manualOpen, setManualOpen] = useState(false);
  // One count per error episode: error flipping true counts once,
  // staying true (re-renders, retries in place) does not inflate it.
  const errorEpisode = useRef(false);

  useEffect(() => {
    const listener = (next: HelpState) => setState(next);
    listeners.add(listener);
    void loadSharedHelp().then((loaded) => setState(loaded));
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!error) {
      errorEpisode.current = false;
      return;
    }
    if (errorEpisode.current || !sharedState) return;
    errorEpisode.current = true;
    const next = recordHelpError(sharedState, screen);
    if (next !== sharedState) persistSharedHelp(next);
  }, [error, screen, state]);

  const trigger: HelpTrigger = state ? helpTrigger(state, screen) : null;
  const open = manualOpen || trigger !== null;
  const help = helpFor(screen, persona, locale);

  if (!open) {
    // A quiet, explicit text button at the reading start -- named,
    // never an icon-only "?", and at least 44pt tall.
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(locale, "helpButton")}
        onPress={() => setManualOpen(true)}
        style={({ pressed }) => ({
          minHeight: 44,
          justifyContent: "center",
          alignSelf: dir.marginEdge === "right" ? "flex-end" : "flex-start",
          paddingHorizontal: 4,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text
          style={{
            color: colors.primary,
            fontSize: scaledFontSize(14, effective),
            lineHeight: scaledLineHeight(14, effective),
            fontFamily: fontFamily.bold,
            textDecorationLine: "underline",
          }}
        >
          {t(locale, "helpButton")}
        </Text>
      </Pressable>
    );
  }

  return (
    <Card>
      <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
        <DaftarMascot size={56} pose="point" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.strong, dir.align]} accessibilityRole="header">
            {help.title}
          </Text>
          <Squiggle width={90} />
        </View>
      </View>
      {trigger === "error" && !manualOpen ? (
        <Text style={[styles.muted, dir.align]}>{t(locale, "helpErrorIntro")}</Text>
      ) : null}
      <Text style={[styles.muted, dir.align]}>{help.body}</Text>
      <Text style={[styles.strong, dir.align]}>
        {t(locale, "helpNextStep")}: {help.next}
      </Text>
      <View style={{ gap: 8 }}>
        <Btn
          label={t(locale, "helpClose")}
          onPress={() => {
            setManualOpen(false);
            if (sharedState && trigger) persistSharedHelp(closeHelp(sharedState, screen, trigger));
          }}
        />
        {state && !state.dismissedForever ? (
          <Btn
            label={t(locale, "helpNever")}
            tone="ghost"
            onPress={() => {
              setManualOpen(false);
              if (sharedState) persistSharedHelp(dismissHelpForever(sharedState));
            }}
          />
        ) : null}
      </View>
    </Card>
  );
}
