// The connection strip that sits at the top of every screen, styled as
// the ruled head of a register page: a status dot in board green /
// brass / stamp red, plain words for the state, and — when operations
// could not sync — explicit retry and discard actions. Nothing about
// offline work is hidden: pending counts and failures stay visible
// until they resolve.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MosaicProgress } from "@/components/madrasti/mosaic-welcome";
import { SyncQueueStrip } from "@/components/madrasti/sync-queue";
import { chipColors, fontFamily, rtl, useMadrastiColors } from "@/components/madrasti/ui";
import { scaledFontSize, scaledLineHeight } from "./comfort";
import { useComfort } from "./comfort-provider";
import { t, type MessageKey } from "./i18n";
import { currentIntegrity, type IntegrityReasonKey } from "./integrity";
import {
  armConfirmation,
  CONFIRMATION_TTL_MS,
  formatNumber,
  isConfirmationValid,
  type Locale,
  type ScopedConfirmation,
} from "./logic";
import { SYNC_DONE_STAMP_MS, syncQueueView } from "./live-ux";
import { syncProgress } from "./opening";
import {
  discardOfflineCorrupt,
  discardOfflineRested,
  getOfflineState,
  retryOfflinePending,
  retryOfflineRested,
  subscribeOffline,
} from "./offline-store";
import { useReduceMotion } from "@/lib/motion";
import { isLite } from "@/lib/variant";

const INTEGRITY_MESSAGE: Record<IntegrityReasonKey, MessageKey> = {
  emulator: "connIntegrityEmulator",
  "dev-build": "connIntegrityDev",
  "store-client": "connIntegrityStoreClient",
};

export function OfflineBanner({ locale }: { locale: Locale }) {
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const bannerFont = scaledFontSize(13, effective);
  const bannerLine = scaledLineHeight(13, effective);
  const insets = useSafeAreaInsets();
  const dir = rtl(locale);
  const offline = useSyncExternalStore(subscribeOffline, getOfflineState, getOfflineState);
  // Environment-integrity notice (emulator / dev build / Expo Go):
  // warn-only, never blocks anything, silent when "ok". Signals are
  // fixed for the session, so this is computed once.
  const integrity = useMemo(() => currentIntegrity(), []);
  // Discarding stuck/corrupt operations is irreversible, so it is never
  // one tap: the first press only arms this explicit confirmation, the
  // second (separate) press executes. Discard is scoped to the current
  // account's queue only; the confirmation text says so.
  // Bound to the arming user+organization and expiring (wave335
  // Expo-7): confirming after a session switch must not discard the
  // new user's queue entries.
  const [confirmDiscard, setConfirmDiscard] = useState<ScopedConfirmation<
    "rested" | "corrupt"
  > | null>(null);
  // Honest sync progress: the largest pending count seen since this
  // sync began is the total; done is what has actually left the queue.
  const syncPeak = useRef(0);
  if (offline.syncing) {
    syncPeak.current = Math.max(syncPeak.current, offline.pending);
  } else if (offline.pending === 0) {
    syncPeak.current = 0;
  }
  const progress = offline.syncing ? syncProgress(syncPeak.current, offline.pending) : null;
  const reduceMotion = useReduceMotion();
  // The «تم» stamp rests after a few seconds; re-render once so it
  // leaves on time instead of lingering until the next state change.
  const [, setStampTick] = useState(0);
  useEffect(() => {
    if (offline.lastFlushAt === null) return;
    const left = offline.lastFlushAt + SYNC_DONE_STAMP_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setStampTick((value) => value + 1), left + 50);
    return () => clearTimeout(timer);
  }, [offline.lastFlushAt]);
  const queueView = syncQueueView({
    pending: offline.pending,
    failed: offline.failed,
    corrupt: offline.corrupt,
    syncing: offline.syncing,
    connectivity: offline.connectivity,
    peak: syncPeak.current,
    lastFlushSent: offline.lastFlushSent,
    lastFlushAt: offline.lastFlushAt,
    now: Date.now(),
    lite: isLite,
    reduceMotion,
  });
  // One retry at a time: a second tap while a retry is starting must
  // not queue a duplicate flush request.
  const [retrying, setRetrying] = useState(false);
  const runRetry = (action: () => Promise<void>) => {
    if (retrying) return;
    setRetrying(true);
    void action().finally(() => setRetrying(false));
  };
  const scope = offline.scope;
  const scopeKey = scope ? `${scope.userId}:${scope.orgId}` : "";
  // Bound to the exact set armed against (pentest5): kind + count.
  // If failures arrive or resolve while the confirmation is shown,
  // it invalidates instead of discarding a different set than the
  // one named in the confirmation text.
  const setKeyFor = (kind: "rested" | "corrupt") =>
    `${kind}:${kind === "rested" ? offline.failed : offline.corrupt}`;
  const armedDiscard =
    confirmDiscard &&
    isConfirmationValid(
      confirmDiscard,
      scopeKey,
      Date.now(),
      CONFIRMATION_TTL_MS,
      setKeyFor(confirmDiscard.kind),
    )
      ? confirmDiscard
      : null;
  useEffect(() => {
    if (!confirmDiscard) return;
    const timer = setTimeout(() => setConfirmDiscard(null), CONFIRMATION_TTL_MS);
    return () => clearTimeout(timer);
  }, [confirmDiscard]);

  const offlineNow = offline.connectivity === "offline";
  const dotColor = offline.syncing
    ? colors.brass
    : offline.failed > 0 || offline.corrupt > 0
      ? colors.stamp
      : offlineNow
        ? colors.late
        : colors.primaryBright;
  // Sync strip of the images: green pastel when connected, amber when
  // offline («غير متصل — سيُزامن لاحقاً»), rose only for real failures.
  const strip = chipColors(
    colors,
    offline.failed > 0 || offline.corrupt > 0
      ? "rose"
      : offlineNow || offline.syncing
        ? "amber"
        : "green",
  );

  const parts: string[] = [
    offline.syncing
      ? t(locale, "connSyncing")
      : offline.connectivity === "offline"
        ? t(locale, "connOffline")
        : t(locale, "connOnline"),
  ];
  if (offline.pending > 0) {
    parts.push(t(locale, "connPending").replace("{count}", formatNumber(offline.pending, locale)));
  }
  if (offline.servingStale) {
    // Cached paint with the connection up is refreshing, not stuck:
    // say which one it is.
    parts.push(t(locale, offline.connectivity === "offline" ? "connStale" : "connRefreshing"));
  }
  const statusText = parts.join(" · ");

  return (
    <View
      style={{
        backgroundColor: strip.backgroundColor,
        borderBottomWidth: 1,
        borderBottomColor: colors.borderGreen,
        paddingTop: insets.top + 6,
        paddingBottom: 6,
        paddingHorizontal: 16,
        direction: dir.direction,
        gap: 4,
      }}
    >
      <View
        accessibilityLiveRegion="polite"
        accessibilityLabel={statusText}
        style={[dir.row, { alignItems: "center", gap: 8 }]}
      >
        <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: dotColor }} />
        <Text
          style={{
            color: strip.color,
            fontSize: bannerFont,
            lineHeight: bannerLine,
            fontFamily: fontFamily.bold,
            ...dir.align,
          }}
        >
          {statusText}
        </Text>
      </View>
      <SyncQueueStrip locale={locale} view={queueView} />
      {offline.syncing ? (
        <View style={{ gap: 4 }}>
          <MosaicProgress
            ratio={progress ? progress.ratio : null}
            label={
              progress
                ? t(locale, "syncProgress")
                    .replace("{done}", formatNumber(progress.done, locale))
                    .replace("{total}", formatNumber(progress.total, locale))
                : t(locale, "connSyncing")
            }
          />
          {progress ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                color: colors.muted,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.regular,
                ...dir.align,
              }}
            >
              {t(locale, "syncProgress")
                .replace("{done}", formatNumber(progress.done, locale))
                .replace("{total}", formatNumber(progress.total, locale))}
            </Text>
          ) : null}
        </View>
      ) : null}
      {offline.storageDegraded ? (
        <Text
          accessibilityRole="alert"
          style={{
            color: colors.stamp,
            fontSize: bannerFont,
            lineHeight: bannerLine,
            fontFamily: fontFamily.bold,
            ...dir.align,
          }}
        >
          {t(locale, "storageDegraded")}
        </Text>
      ) : null}
      {integrity.level === "warn" ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityLabel={integrity.reasons
            .map((reason) => t(locale, INTEGRITY_MESSAGE[reason.key]))
            .join(" ")}
          style={{ minHeight: 44, justifyContent: "center", gap: 2 }}
        >
          {integrity.reasons.map((reason) => (
            <Text
              key={reason.code}
              style={{
                color: colors.brass,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.bold,
                ...dir.align,
              }}
            >
              {t(locale, INTEGRITY_MESSAGE[reason.key])}
            </Text>
          ))}
        </View>
      ) : null}
      {offline.pending > 0 && !offline.syncing ? (
        <View style={[dir.row, { alignItems: "center", gap: 16, flexWrap: "wrap" }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(locale, "connRetryPending")}
            accessibilityState={{ disabled: retrying, busy: retrying }}
            disabled={retrying}
            onPress={() => runRetry(retryOfflinePending)}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text
              style={{
                color: colors.primary,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.bold,
                ...dir.align,
              }}
            >
              {t(locale, "connRetryPending")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {offline.failed > 0 ? (
        <View style={[dir.row, { alignItems: "center", gap: 16, flexWrap: "wrap" }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(locale, "connFailed").replace(
              "{count}",
              formatNumber(offline.failed, locale),
            )}
            onPress={() => runRetry(retryOfflineRested)}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text
              style={{
                color: colors.stamp,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.bold,
                ...dir.align,
              }}
            >
              {t(locale, "connFailed").replace("{count}", formatNumber(offline.failed, locale))}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(locale, "discardStuck")}
            onPress={() =>
              setConfirmDiscard(
                armConfirmation("rested", scopeKey, Date.now(), setKeyFor("rested")),
              )
            }
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text
              style={{
                color: colors.muted,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.regular,
                ...dir.align,
              }}
            >
              {t(locale, "discardStuck")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {offline.corrupt > 0 ? (
        <View style={[dir.row, { alignItems: "center", gap: 16, flexWrap: "wrap" }]}>
          <Text
            accessibilityLiveRegion="polite"
            style={{
              color: colors.stamp,
              fontSize: bannerFont,
              lineHeight: bannerLine,
              fontFamily: fontFamily.bold,
              ...dir.align,
            }}
          >
            {t(locale, "connCorrupt").replace("{count}", formatNumber(offline.corrupt, locale))}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(locale, "discardCorrupt")}
            onPress={() =>
              setConfirmDiscard(
                armConfirmation("corrupt", scopeKey, Date.now(), setKeyFor("corrupt")),
              )
            }
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text
              style={{
                color: colors.muted,
                fontSize: bannerFont,
                lineHeight: bannerLine,
                fontFamily: fontFamily.regular,
                ...dir.align,
              }}
            >
              {t(locale, "discardCorrupt")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {armedDiscard !== null ? (
        <View accessibilityRole="alert" style={{ gap: 4 }}>
          <Text
            style={{
              color: colors.stamp,
              fontSize: bannerFont,
              lineHeight: bannerLine,
              fontFamily: fontFamily.bold,
              ...dir.align,
            }}
          >
            {t(
              locale,
              armedDiscard.kind === "rested"
                ? "confirmDiscardStuckTitle"
                : "confirmDiscardCorruptTitle",
            )}
          </Text>
          <Text
            style={{
              color: colors.muted,
              fontSize: bannerFont,
              lineHeight: bannerLine,
              fontFamily: fontFamily.regular,
              ...dir.align,
            }}
          >
            {t(
              locale,
              armedDiscard.kind === "rested"
                ? "confirmDiscardStuckBody"
                : "confirmDiscardCorruptBody",
            ).replace(
              "{count}",
              formatNumber(
                armedDiscard.kind === "rested" ? offline.failed : offline.corrupt,
                locale,
              ),
            )}
          </Text>
          <View style={[dir.row, { alignItems: "center", gap: 16, flexWrap: "wrap" }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, "confirmDiscard")}
              onPress={() => {
                if (
                  !confirmDiscard ||
                  !isConfirmationValid(
                    confirmDiscard,
                    scopeKey,
                    Date.now(),
                    CONFIRMATION_TTL_MS,
                    setKeyFor(confirmDiscard.kind),
                  ) ||
                  !scope
                ) {
                  setConfirmDiscard(null);
                  return;
                }
                const kind = confirmDiscard.kind;
                setConfirmDiscard(null);
                // Scope-checked again at execution (Expo-7).
                void (kind === "rested"
                  ? discardOfflineRested(scope)
                  : discardOfflineCorrupt(scope));
              }}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text
                style={{
                  color: colors.stamp,
                  fontSize: bannerFont,
                  lineHeight: bannerLine,
                  fontFamily: fontFamily.bold,
                  ...dir.align,
                }}
              >
                {t(locale, "confirmDiscard")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, "cancel")}
              onPress={() => setConfirmDiscard(null)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text
                style={{
                  color: colors.muted,
                  fontSize: bannerFont,
                  lineHeight: bannerLine,
                  fontFamily: fontFamily.regular,
                  ...dir.align,
                }}
              >
                {t(locale, "cancel")}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}
