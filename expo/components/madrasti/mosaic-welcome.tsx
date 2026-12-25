import { useEffect, useRef } from "react";
import { Animated, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { fontFamily, useMadrastiColors } from "./theme";
import { resolveDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import { mosaicTiles, type Locale } from "@/lib/madrasti/logic";
import { useReduceMotion } from "@/lib/motion";

/**
 * «دفتر» — the register itself, waving from the margin rule. The same
 * original mascot as the web (src/components/app/MosaicWelcome.tsx):
 * an open attendance register with the red margin line, ruled rows, a
 * stamp-red cheek and a pencil arm raised in greeting. Drawn with
 * react-native-svg paths only — no image asset, works offline, and
 * stays legible at 44pt on a weak phone.
 */
export function DaftarMascot({ size = 64 }: { size?: number }) {
  const c = useMadrastiColors();
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" accessibilityElementsHidden>
      <Path
        d="M74 58 L88 34"
        fill="none"
        stroke={c.primary}
        strokeWidth={5}
        strokeLinecap="round"
      />
      <Path d="M88 34 l3.5-8 2.5 8.5z" fill={c.brass} />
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
      <Path
        d="M42 50c2 2.4 10 2.4 12 0"
        fill="none"
        stroke={c.ink}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <Circle cx={33} cy={49} r={3.4} fill={c.stamp} opacity={0.7} />
      <Circle cx={63} cy={49} r={3.4} fill={c.stamp} opacity={0.7} />
      <Path d="M36 76v6M60 76v6" stroke={c.primary} strokeWidth={4.5} strokeLinecap="round" />
    </Svg>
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
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}
    >
      {tiles.map((tile, i) => (
        <MosaicTile
          key={i}
          tile={tile}
          index={i}
          fontSize={fontSize}
          color={colors.primary}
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
  const margin =
    dir.marginEdge === "right"
      ? { borderRightWidth: 3, borderRightColor: colors.margin }
      : { borderLeftWidth: 3, borderLeftColor: colors.margin };
  return (
    <View
      style={[
        {
          backgroundColor: colors.card,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
          padding: compact ? 12 : 16,
          direction: dir.direction,
        },
        margin,
      ]}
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
