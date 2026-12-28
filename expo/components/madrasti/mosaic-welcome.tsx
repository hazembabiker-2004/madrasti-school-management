import { useEffect, useRef } from "react";
import { Animated, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { fontFamily, useMadrastiColors } from "./theme";
import { resolveDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import { mosaicTiles, stripBidiControls, type Locale } from "@/lib/madrasti/logic";
import { filledTiles } from "@/lib/madrasti/opening";
import { useReduceMotion } from "@/lib/motion";

/**
 * «دفتر» — the register itself, waving from the margin rule. The same
 * original mascot as the web (src/components/app/MosaicWelcome.tsx):
 * an open attendance register with the red margin line, ruled rows, a
 * stamp-red cheek and a pencil arm raised in greeting. Drawn with
 * react-native-svg paths only — no image asset, works offline, and
 * stays legible at 44pt on a weak phone.
 */
export type DaftarPose =
  | "wave"
  | "point"
  | "stamp"
  | "carry"
  | "trip"
  | "search"
  | "key"
  | "bell"
  | "code"
  | "shield"
  | "certificate"
  | "sleep";

export function DaftarMascot({
  size = 64,
  pose = "wave",
}: {
  size?: number;
  /** Same gestures as the web register: greeting, pointing, stamping,
      carrying the sheet, or tripped over its pencil (connection). */
  pose?: DaftarPose;
}) {
  const c = useMadrastiColors();
  const arm =
    pose === "point"
      ? "rotate(38 74 58)"
      : pose === "stamp"
        ? "rotate(62 74 58)"
        : pose === "carry"
          ? "rotate(88 74 58)"
          : pose === "trip"
            ? "rotate(128 74 58)"
            : undefined;
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" accessibilityElementsHidden>
      <Path
        d="M74 58 L88 34"
        fill="none"
        stroke={c.primary}
        strokeWidth={5}
        strokeLinecap="round"
        transform={arm}
      />
      <Path d="M88 34 l3.5-8 2.5 8.5z" fill={c.brass} transform={arm} />
      <Path
        d="M48 22c-6.5-4-14-5.2-22-4v52c8-1.2 15.5 0 22 4 6.5-4 14-5.2 22-4V18c-8-1.2-15.5 0-22 4z"
        fill={c.card}
        stroke={c.ink}
        strokeWidth={4}
        strokeLinejoin="round"
      />
      <Path d="M48 22v52" stroke={c.brass} strokeWidth={3} strokeLinecap="round" />
      <Path d="M64 19.5v49" stroke={c.stamp} strokeWidth={2.6} strokeLinecap="round" />
      <Path
        d="M31 62h11M54 62h11M31 68h11M54 68h11"
        stroke={c.muted}
        strokeWidth={2.4}
        strokeLinecap="round"
        opacity={0.6}
      />
      <Circle cx={39} cy={40} r={3.2} fill={c.ink} />
      <Circle cx={57} cy={40} r={3.2} fill={c.ink} />
      {pose === "trip" ? (
        <>
          <Path
            d="M42 52c2-2 4 2 6 0s4 2 6 0"
            fill="none"
            stroke={c.ink}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <Path
            d="M34 32l9-3M53 29l9 3"
            fill="none"
            stroke={c.ink}
            strokeWidth={2.6}
            strokeLinecap="round"
          />
          <Path
            d="M18 88l20-4"
            fill="none"
            stroke={c.primary}
            strokeWidth={4.5}
            strokeLinecap="round"
          />
          <Path d="M38 84l6-1-4.5 4z" fill={c.brass} />
        </>
      ) : (
        <Path
          d="M42 50c2 2.4 10 2.4 12 0"
          fill="none"
          stroke={c.ink}
          strokeWidth={3.2}
          strokeLinecap="round"
        />
      )}
      <Circle cx={33} cy={49} r={3.4} fill={c.stamp} opacity={0.7} />
      <Circle cx={63} cy={49} r={3.4} fill={c.stamp} opacity={0.7} />
      <Path d="M36 76v6M60 76v6" stroke={c.primary} strokeWidth={4.5} strokeLinecap="round" />
      {/* Green cover spine + red ribbon, as دفتر in the 16 images. */}
      <Path d="M26 18v52" stroke={c.primary} strokeWidth={5} strokeLinecap="round" />
      <Path d="M58 74l4 10 4-10z" fill={c.marginRed} />
      {pose === "search" ? (
        <>
          <Circle cx={62} cy={44} r={13} fill="none" stroke={c.inkNavy} strokeWidth={4} />
          <Path d="M72 54l10 10" stroke={c.brass} strokeWidth={5} strokeLinecap="round" />
        </>
      ) : pose === "key" ? (
        <>
          <Circle cx={16} cy={34} r={7} fill="none" stroke={c.brass} strokeWidth={4} />
          <Path
            d="M21 39l10 10M27 45l5-2M24 42l4-4"
            stroke={c.brass}
            strokeWidth={4}
            strokeLinecap="round"
          />
        </>
      ) : pose === "bell" ? (
        <Path
          d="M14 52v-8a8 8 0 0 1 16 0v8l3 4H11zM19 60a3 3 0 0 0 6 0"
          fill={c.brass}
          stroke={c.inkNavy}
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
      ) : pose === "code" ? (
        <Path
          d="M10 40l-6 6 6 6M22 40l6 6-6 6"
          fill="none"
          stroke={c.primary}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : pose === "shield" ? (
        <Path
          d="M76 30l10 4v10c0 8-4 13-10 16-6-3-10-8-10-16V34zM71 44l4 4 7-8"
          fill={c.primary}
          stroke={c.primaryDeep}
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
      ) : pose === "certificate" ? (
        <>
          <Circle cx={78} cy={62} r={9} fill={c.brass} stroke={c.inkNavy} strokeWidth={2.4} />
          <Path d="M74 69l-3 10 7-4 7 4-3-10" fill={c.marginRed} />
        </>
      ) : pose === "sleep" ? (
        <Path
          d="M70 24h10l-10 10h10M82 14h7l-7 7h7"
          fill="none"
          stroke={c.muted}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  );
}

/** دفتر's speech bubble («مرحباً بك!» / «صباح الخير!» / «أهلاً بك!»). */
export function SpeechBubble({ children }: { children: string }) {
  const c = useMadrastiColors();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: c.card,
        borderWidth: 1.5,
        borderColor: c.borderGreen,
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 6,
        transform: [{ rotate: "-2deg" }],
      }}
    >
      <Text
        style={{
          color: c.primary,
          fontSize: 14,
          lineHeight: 23,
          fontWeight: "700",
          fontFamily: fontFamily.bold,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

function MosaicTile({
  tile,
  index,
  fontSize,
  color,
  reduceMotion,
}: {
  tile: string;
  index: number;
  fontSize: number;
  color: string;
  reduceMotion: boolean;
}) {
  const progress = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const timer = setTimeout(
      () => {
        Animated.timing(progress, {
          toValue: 1,
          duration: 420,
          useNativeDriver: true,
        }).start();
      },
      Math.min(index * 36, 720),
    );
    return () => clearTimeout(timer);
  }, [index, progress, reduceMotion]);
  const angle = Math.sin(index * 2.399963) * 1.4;
  const dist = 14 + ((index * 7) % 13);
  return (
    <Animated.View
      style={{
        opacity: progress,
        transform: [
          {
            translateX: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [Math.round(Math.cos(angle) * dist), 0],
            }),
          },
          {
            translateY: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [Math.round(Math.sin(angle) * dist - 10), 0],
            }),
          },
          {
            rotate: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [`${Math.round(Math.sin(index * 1.7) * 16)}deg`, "0deg"],
            }),
          },
        ],
      }}
    >
      <Text
        style={{
          color,
          fontSize,
          lineHeight: Math.round(fontSize * 1.5),
          fontWeight: "800",
          fontFamily: fontFamily.bold,
        }}
      >
        {tile}
      </Text>
    </Animated.View>
  );
}

/**
 * The organization name assembling tile by tile, like mosaic pieces set
 * into the register cover. Transform/opacity on the native driver only;
 * reduced motion (and the lite profile's calmer tempo) settles it
 * instantly. Screen readers hear the whole name once.
 */
export function MosaicName({ name, fontSize = 24 }: { name: string; fontSize?: number }) {
  const colors = useMadrastiColors();
  const reduceMotion = useReduceMotion();
  // Per word, not per letter: separate Text letters break Arabic joining.
  const tiles = mosaicTiles(name).join("").split(" ").filter(Boolean);
  return (
    <View
      accessible
      accessibilityLabel={name}
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}
    >
      {tiles.map((tile, i) => (
        <MosaicTile
          key={i}
          tile={tile}
          index={i}
          fontSize={fontSize}
          color={i % 2 === 0 ? colors.primary : colors.inkNavy}
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  );
}

/**
 * Welcome/loading greeting: دفتر waves, the organization name assembles
 * as mosaic, then the person's data follows. Compact form rides every
 * loading state; the full form is the dashboard welcome sheet.
 */
export function WelcomeMosaic({
  locale,
  orgName,
  greeting,
  hint,
  compact = false,
}: {
  locale: Locale;
  orgName?: string | undefined;
  greeting?: string | undefined;
  hint?: string | undefined;
  compact?: boolean;
}) {
  const colors = useMadrastiColors();
  const dir = resolveDirection(locale);
  const name = orgName ?? t(locale, "appName");
  const muted = {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 23,
    fontFamily: fontFamily.regular,
  } as const;
  // A register sheet, same grammar as Card in ui.tsx: paper surface,
  // hairline border, red margin rule at the reading start.
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: colors.borderGreen,
        padding: compact ? 12 : 18,
        direction: dir.direction,
        shadowColor: colors.inkNavy,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.07,
        shadowRadius: 10,
        elevation: 2,
      }}
    >
      <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
        <DaftarMascot size={compact ? 44 : 72} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {greeting ? <Text style={[muted, dir.align]}>{greeting}</Text> : null}
          <MosaicName name={name} fontSize={compact ? 19 : 26} />
          {hint ? <Text style={[muted, dir.align]}>{hint}</Text> : null}
        </View>
      </View>
    </View>
  );
}

/**
 * دفتر waving: one gentle rock of the whole register on the native
 * driver (transform only, cheap on a weak phone), stilled completely
 * under reduced motion. Used by the opening mosaic and the first-run
 * welcome; the compact loading sheet keeps the still mascot.
 */
export function WavingDaftar({ size = 96 }: { size?: number }) {
  const reduceMotion = useReduceMotion();
  const rock = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      rock.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(rock, { toValue: 1, duration: 520, useNativeDriver: true }),
        Animated.timing(rock, { toValue: -1, duration: 640, useNativeDriver: true }),
        Animated.timing(rock, { toValue: 0, duration: 420, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, rock]);
  return (
    <Animated.View
      style={{
        transform: [
          {
            rotate: rock.interpolate({
              inputRange: [-1, 1],
              outputRange: ["-3deg", "3deg"],
            }),
          },
          {
            translateY: rock.interpolate({
              inputRange: [-1, 0, 1],
              outputRange: [0, -3, 0],
            }),
          },
        ],
      }}
    >
      <DaftarMascot size={size} />
    </Animated.View>
  );
}

const PROGRESS_TILES = 12;

/**
 * Progress in the mosaic language: ruled register segments filling
 * tile by tile. With a real ratio (sync counts) the filled tiles and
 * the progressbar value are exact; with `ratio: null` the tiles pulse
 * in turn — indeterminate, claiming no percentage it does not know.
 * Opacity only, native driver, still under reduced motion.
 */
export function MosaicProgress({ ratio, label }: { ratio: number | null; label: string }) {
  const colors = useMadrastiColors();
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  const indeterminate = ratio === null;
  useEffect(() => {
    if (!indeterminate || reduceMotion) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1080, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [indeterminate, pulse, reduceMotion]);
  const filled = indeterminate ? 0 : filledTiles(ratio, PROGRESS_TILES);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      {...(indeterminate
        ? {}
        : {
            accessibilityValue: {
              min: 0,
              max: 100,
              now: Math.round(Math.min(1, Math.max(0, ratio)) * 100),
            },
          })}
      style={{ flexDirection: "row", gap: 4, alignSelf: "stretch" }}
    >
      {Array.from({ length: PROGRESS_TILES }, (_, i) => {
        const at = i / PROGRESS_TILES;
        return (
          <Animated.View
            key={i}
            style={{
              flex: 1,
              height: 8,
              borderRadius: 999,
              backgroundColor:
                !indeterminate && i < filled ? colors.primaryBright : colors.paperDeep,
              opacity: indeterminate
                ? reduceMotion
                  ? 0.55
                  : pulse.interpolate({
                      inputRange: [Math.max(0, at - 0.18), at, Math.min(1, at + 0.18)],
                      outputRange: [0.3, 1, 0.3],
                      extrapolate: "clamp",
                    })
                : 1,
            }}
          />
        );
      })}
    </View>
  );
}

/**
 * The one loading language of the app — opening, screen loads and
 * sync all speak it: دفتر beside the name assembling as mosaic, a
 * plain hint, and the ruled-tile progress. Compact sheet form; the
 * full-screen opening below is the same sheet grown to a cover.
 */
export function MosaicLoading({
  locale,
  orgName,
  message,
  progressRatio = null,
  progressLabel,
}: {
  locale: Locale;
  orgName?: string | undefined;
  message?: string | undefined;
  /** Exact ratio when counts are known (sync); null = indeterminate. */
  progressRatio?: number | null;
  progressLabel?: string | undefined;
}) {
  const colors = useMadrastiColors();
  const dir = resolveDirection(locale);
  const name = orgName ? stripBidiControls(orgName) : t(locale, "appName");
  const hint = message ?? t(locale, "loading");
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: true }}
      style={{
        backgroundColor: colors.card,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: colors.borderGreen,
        padding: 14,
        gap: 10,
        direction: dir.direction,
      }}
    >
      <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
        <DaftarMascot size={44} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <MosaicName name={name} fontSize={19} />
          <Text
            style={[
              {
                color: colors.muted,
                fontSize: 14,
                lineHeight: 23,
                fontFamily: fontFamily.regular,
              },
              dir.align,
            ]}
          >
            {hint}
          </Text>
        </View>
      </View>
      <MosaicProgress ratio={progressRatio} label={progressLabel ?? hint} />
    </View>
  );
}

/**
 * The opening cover, first thing on screen: دفتر waves while the name
 * — «مدرستي» before sign-in, the school's name from the local cache
 * after it — assembles as mosaic over the register's double rule.
 * Purely local (SVG + Animated native driver), so it works offline
 * and on weak phones; the caller lifts it the moment the app is
 * ready. It covers the whole screen and takes every touch, so no tap
 * lands on a half-ready screen underneath.
 */
export function OpeningMosaic({ locale, name }: { locale: Locale; name: string }) {
  const colors = useMadrastiColors();
  const dir = resolveDirection(locale);
  const shown = stripBidiControls(name);
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: true }}
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: colors.bg,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 32,
        gap: 14,
        direction: dir.direction,
        zIndex: 40,
        overflow: "hidden",
      }}
    >
      {/* Ruled notebook paper + red margin + spiral holes (SPEC §4/§8.14). */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      >
        {Array.from({ length: 40 }, (_, i) => (
          <View
            key={i}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 28 * (i + 1),
              height: 1,
              backgroundColor: colors.line,
            }}
          />
        ))}
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 1.5,
            backgroundColor: colors.marginRed,
            opacity: 0.55,
            ...(dir.marginEdge === "right" ? { right: 18 } : { left: 18 }),
          }}
        />
        {Array.from({ length: 14 }, (_, i) => (
          <View
            key={`hole-${i}`}
            style={{
              position: "absolute",
              top: 32 + i * 64,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: colors.paperDeep,
              borderWidth: 1,
              borderColor: colors.border,
              ...(dir.marginEdge === "right" ? { left: 6 } : { right: 6 }),
            }}
          />
        ))}
      </View>
      <SpeechBubble>{locale === "ar" ? "أهلاً بك!" : "Welcome!"}</SpeechBubble>
      <WavingDaftar size={112} />
      <Text
        style={{
          color: colors.muted,
          fontSize: 15,
          lineHeight: 24,
          fontFamily: fontFamily.regular,
          textAlign: "center",
        }}
      >
        {t(locale, "welcomeTo")}
      </Text>
      <View style={{ alignItems: "center" }}>
        <MosaicName name={shown} fontSize={34} />
      </View>
      <View style={{ alignSelf: "stretch", gap: 3 }}>
        <View style={{ height: 3, backgroundColor: colors.primary }} />
        <View
          style={{ height: 2, backgroundColor: colors.marginRed, opacity: 0.7, borderRadius: 999 }}
        />
      </View>
      <Text
        style={{
          color: colors.muted,
          fontSize: 14,
          lineHeight: 23,
          fontFamily: fontFamily.regular,
          textAlign: "center",
        }}
      >
        {t(locale, "openingHint")}
      </Text>
      <View style={{ alignSelf: "stretch", maxWidth: 280, width: "100%" }}>
        <MosaicProgress ratio={null} label={t(locale, "openingHint")} />
      </View>
    </View>
  );
}
