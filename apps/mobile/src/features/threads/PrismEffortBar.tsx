import * as Haptics from "expo-haptics";
import { useId, useRef, useState } from "react";
import {
  Pressable,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import {
  Defs,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Circle,
  Svg,
} from "react-native-svg";

import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

type Rgb = readonly [number, number, number];

const PRISM_PALETTE: ReadonlyArray<Rgb> = [
  [88, 175, 255],
  [62, 138, 255],
  [135, 108, 255],
  [238, 92, 198],
  [255, 206, 112],
];

const DUST_POINTS = Array.from({ length: 18 }, (_, i) => {
  const s1 = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  const s2 = Math.sin(i * 269.5 + 183.3) * 43758.5453;
  return {
    id: `dust-${i}`,
    x: 0.04 + (s1 - Math.floor(s1)) * 0.92,
    y: 0.16 + (s2 - Math.floor(s2)) * 0.68,
    r: 0.9 + (i % 3) * 0.45,
  };
});

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function samplePrismColor(ratio: number, alpha = 1): string {
  const x = clamp(ratio, 0, 1) * (PRISM_PALETTE.length - 1);
  const i = Math.min(PRISM_PALETTE.length - 2, Math.floor(x));
  const t = x - i;
  const a = PRISM_PALETTE[i]!;
  const b = PRISM_PALETTE[i + 1]!;
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgba(${r},${g},${bl},${alpha})`;
}

export interface PrismEffortBarChoice {
  readonly id: string;
  readonly label: string;
  readonly isDefault?: boolean | undefined;
}

const TRACK_H = 44;
const PAD = 22;

export function PrismEffortBar(props: {
  readonly title: string;
  readonly choices: ReadonlyArray<PrismEffortBarChoice>;
  readonly currentValue: string | undefined;
  readonly onSelect: (choiceId: string) => void;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const gradId = useId().replace(/:/g, "");
  const [trackWidth, setTrackWidth] = useState(300);
  const lastPickedRef = useRef<string | undefined>(props.currentValue);

  const count = Math.max(1, props.choices.length);
  const foundIndex = props.choices.findIndex((c) => c.id === props.currentValue);
  const activeIndex = Math.max(
    0,
    foundIndex < 0 ? props.choices.findIndex((c) => c.isDefault) : foundIndex,
  );
  const ratio = count <= 1 ? 0 : activeIndex / (count - 1);
  const activeChoice = props.choices[activeIndex];
  const accent = samplePrismColor(ratio, 1);
  const frameBg = isDark
    ? themeColorWithAlpha(themeVariables["--color-border"], 0.6)
    : themeColorWithAlpha(themeVariables["--color-border"], 0.85);
  const trackBg = isDark ? themeVariables["--color-screen"] : themeVariables["--color-subtle"];
  const trackGradStart = isDark
    ? themeVariables["--color-screen"]
    : themeVariables["--color-subtle"];
  const trackGradMid = isDark ? themeVariables["--color-card"] : themeVariables["--color-card"];
  const trackGradEnd = isDark
    ? themeVariables["--color-screen"]
    : themeVariables["--color-subtle-strong"];
  const coreColor = isDark ? "#ffffff" : accent;
  const thumbHighlight = isDark ? "#ffffff" : themeVariables["--color-card"];
  const starFill = isDark ? "#ffffff" : accent;
  const litDustColor = isDark ? "#ffffff" : accent;
  const unlitDustColor = isDark
    ? themeColorWithAlpha(themeVariables["--color-foreground-muted"], 0.7)
    : themeVariables["--color-foreground-muted"];
  const passedDetentColor = isDark
    ? "rgba(255,255,255,0.9)"
    : themeColorWithAlpha(themeVariables["--color-foreground"], 0.55);
  const unpassedDetentColor = isDark
    ? "rgba(255,255,255,0.24)"
    : themeColorWithAlpha(themeVariables["--color-foreground-muted"], 0.35);

  const w = Math.max(160, trackWidth);
  const h = TRACK_H;
  const pad = Math.min(PAD, Math.max(16, w * 0.12));
  const kx = pad + ratio * Math.max(1, w - pad * 2);
  const ky = h / 2;

  const lw = 34;
  const lh = 28;
  const arm = 5 + ratio * 4.5;
  const starPath = `M ${kx} ${ky - arm} Q ${kx + 1} ${ky - 1} ${kx + arm * 0.9} ${ky} Q ${kx + 1} ${ky + 1} ${kx} ${ky + arm} Q ${kx - 1} ${ky + 1} ${kx - arm * 0.9} ${ky} Q ${kx - 1} ${ky - 1} ${kx} ${ky - arm} Z`;

  const emitIndex = (nextIndex: number) => {
    const choice = props.choices[clamp(nextIndex, 0, count - 1)];
    if (!choice || choice.id === lastPickedRef.current) return;
    lastPickedRef.current = choice.id;
    void Haptics.selectionAsync();
    props.onSelect(choice.id);
  };

  const pickAtLocationX = (locationX: number) => {
    if (count <= 1) return;
    const raw = clamp((locationX - pad) / Math.max(1, w - pad * 2), 0, 1);
    emitIndex(Math.round(raw * (count - 1)));
  };

  const handleLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0 && measured !== trackWidth) {
      setTrackWidth(measured);
    }
  };

  const handleGrant = (event: GestureResponderEvent) => {
    lastPickedRef.current = props.currentValue;
    pickAtLocationX(event.nativeEvent.locationX);
  };

  const handleMove = (event: GestureResponderEvent) => {
    pickAtLocationX(event.nativeEvent.locationX);
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-2xs font-t3-medium text-foreground-muted">{props.title}</Text>
        <View className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-subtle px-2.5 py-0.5">
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: accent,
            }}
          />
          <Text numberOfLines={1} className="text-xs font-t3-semibold text-foreground">
            {activeChoice?.label ?? ""}
          </Text>
        </View>
      </View>

      <View
        onLayout={handleLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        accessibilityRole="adjustable"
        accessibilityLabel={props.title}
        accessibilityValue={{
          min: 0,
          max: count - 1,
          now: activeIndex,
          text: activeChoice?.label,
        }}
        style={{
          height: TRACK_H + 6,
          borderRadius: 15,
          padding: 3,
          backgroundColor: frameBg,
        }}
      >
        <View
          style={{
            flex: 1,
            borderRadius: 12,
            overflow: "hidden",
            backgroundColor: trackBg,
          }}
        >
          <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
            <Defs>
              <LinearGradient id={`${gradId}-bg`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={trackGradStart} />
                <Stop offset="0.5" stopColor={trackGradMid} />
                <Stop offset="1" stopColor={trackGradEnd} />
              </LinearGradient>
              <LinearGradient id={`${gradId}-beam`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#2676ff" stopOpacity={isDark ? "0.45" : "0.28"} />
                <Stop offset="0.38" stopColor="#38ceff" stopOpacity={isDark ? "0.65" : "0.42"} />
                <Stop offset="0.72" stopColor="#8a66ff" stopOpacity={isDark ? "0.82" : "0.56"} />
                <Stop offset="1" stopColor={accent} stopOpacity={isDark ? "0.96" : "0.72"} />
              </LinearGradient>
              <LinearGradient id={`${gradId}-core`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={coreColor} stopOpacity={isDark ? "0.14" : "0.25"} />
                <Stop offset="0.72" stopColor={coreColor} stopOpacity={isDark ? "0.78" : "0.75"} />
                <Stop offset="1" stopColor={coreColor} stopOpacity="0.98" />
              </LinearGradient>
              <LinearGradient id={`${gradId}-glass`} x1="0" y1="0" x2="1" y2="1">
                <Stop
                  offset="0"
                  stopColor={thumbHighlight}
                  stopOpacity={isDark ? "0.44" : "0.94"}
                />
                <Stop
                  offset="0.32"
                  stopColor={thumbHighlight}
                  stopOpacity={isDark ? "0.08" : "0.82"}
                />
                <Stop
                  offset="0.78"
                  stopColor={thumbHighlight}
                  stopOpacity={isDark ? "0.04" : "0.72"}
                />
                <Stop offset="1" stopColor={accent} stopOpacity={isDark ? "0.38" : "0.32"} />
              </LinearGradient>
              <LinearGradient id={`${gradId}-rim`} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor={thumbHighlight} stopOpacity="0.92" />
                <Stop offset="0.5" stopColor={accent} stopOpacity={isDark ? "0.3" : "0.55"} />
                <Stop offset="1" stopColor={accent} stopOpacity="0.95" />
              </LinearGradient>
              <RadialGradient id={`${gradId}-glow`} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={accent} stopOpacity={isDark ? "0.52" : "0.34"} />
                <Stop offset="1" stopColor={accent} stopOpacity="0" />
              </RadialGradient>
            </Defs>

            <Rect x={0} y={0} width={w} height={h} fill={`url(#${gradId}-bg)`} />

            {/* Ambient prism aura */}
            <Rect
              x={4}
              y={ky - (8 + ratio * 7)}
              width={Math.max(20, kx + 4)}
              height={16 + ratio * 14}
              rx={12}
              fill={`url(#${gradId}-beam)`}
              opacity={isDark ? 0.48 + ratio * 0.34 : 0.36 + ratio * 0.28}
            />

            {/* Dispersed upper & lower rays */}
            <Path
              d={`M 6 ${ky - 6 - ratio * 5} Q ${kx * 0.55} ${ky - 8 - ratio * 5} ${kx} ${ky}`}
              stroke={isDark ? "rgba(78,226,255,0.68)" : "rgba(38,118,255,0.45)"}
              strokeWidth={2}
              fill="none"
            />
            {ratio > 0.25 ? (
              <Path
                d={`M 6 ${ky + 6 + ratio * 5} Q ${kx * 0.55} ${ky + 8 + ratio * 5} ${kx} ${ky}`}
                stroke={
                  ratio > 0.65
                    ? isDark
                      ? "rgba(255,110,196,0.75)"
                      : "rgba(219,70,165,0.52)"
                    : isDark
                      ? "rgba(152,112,255,0.72)"
                      : "rgba(122,86,232,0.48)"
                }
                strokeWidth={2}
                fill="none"
              />
            ) : null}

            {/* High-energy beam core */}
            <Line
              x1={8}
              y1={ky}
              x2={kx}
              y2={ky}
              stroke={`url(#${gradId}-core)`}
              strokeWidth={1.6 + ratio * 1.3}
              strokeLinecap="round"
            />

            {/* Optical dust motes */}
            {DUST_POINTS.map((dot) => {
              const px = dot.x * w;
              const py = dot.y * h;
              const lit = px <= kx + 8;
              return (
                <Circle
                  key={dot.id}
                  cx={px}
                  cy={py}
                  r={lit ? dot.r : dot.r * 0.6}
                  fill={lit ? litDustColor : unlitDustColor}
                  opacity={lit ? (isDark ? 0.68 : 0.55) : isDark ? 0.16 : 0.22}
                />
              );
            })}

            {/* Detent dots */}
            {props.choices.map((c, idx) => {
              const dx = count <= 1 ? w / 2 : pad + (idx / (count - 1)) * (w - pad * 2);
              const passed = idx <= activeIndex;
              return (
                <Circle
                  key={c.id}
                  cx={dx}
                  cy={h - 5}
                  r={idx === activeIndex ? 2 : 1.1}
                  fill={passed ? passedDetentColor : unpassedDetentColor}
                />
              );
            })}

            {/* Lens halo + crystal glass prism thumb */}
            <Circle cx={kx} cy={ky} r={22} fill={`url(#${gradId}-glow)`} />
            <Rect
              x={kx - lw / 2}
              y={ky - lh / 2}
              width={lw}
              height={lh}
              rx={9.5}
              fill={`url(#${gradId}-glass)`}
              stroke={`url(#${gradId}-rim)`}
              strokeWidth={1.3}
            />
            <Path d={starPath} fill={starFill} />
          </Svg>
        </View>
      </View>

      <View className="flex-row items-center justify-between px-0.5">
        {props.choices.map((choice, idx) => {
          const selected = idx === activeIndex;
          return (
            <Pressable
              key={choice.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => {
                if (choice.id === props.currentValue) return;
                void Haptics.selectionAsync();
                props.onSelect(choice.id);
              }}
              className="min-h-[36px] flex-1 items-center justify-center rounded-md px-1 active:opacity-75"
            >
              <Text
                numberOfLines={1}
                className={
                  selected
                    ? "text-xs font-t3-semibold text-foreground"
                    : "text-2xs font-t3-medium text-foreground-muted"
                }
              >
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
