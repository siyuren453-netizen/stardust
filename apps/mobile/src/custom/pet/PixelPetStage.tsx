import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, useColorScheme, View, type LayoutChangeEvent } from "react-native";
import Svg, { G, Path, Rect } from "react-native-svg";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import {
  clampBubbleX,
  MOBILE_BUBBLE_MAX_WIDTH_PX,
  MOBILE_FRAME_INTERVAL_MS,
  MOBILE_PET_HEIGHT_PX,
  MOBILE_PET_PIXEL_SIZE,
  MOBILE_PET_STAGE_HEIGHT_PX,
  MOBILE_PET_WIDTH_PX,
  PixelPetEngine,
  resolveEffectiveMotionMode,
  resolveOnDutyPetId,
  resolvePetFaction,
  setPetMotionMode,
  setPixelPetEnabled,
  togglePetEnabled,
  usePetPreferences,
  type MobilePetSessionStatus,
  type PetMotionMode,
  type PetStageRenderSnapshot,
  type PetTreatKind,
} from "./petEngine";
import {
  ALL_PET_IDS,
  getMicroEffectColorPaths,
  getPetSpriteColorPaths,
  MICRO_EFFECT_SPRITES,
  PET_METADATA,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  type MicroEffectKind,
  type PetId,
  type PetPose,
} from "./petSprites";

const MODE_OPTIONS: ReadonlyArray<{ readonly id: PetMotionMode; readonly label: string }> = [
  { id: "vivid", label: msg("Vivid") },
  { id: "quiet", label: msg("Quiet") },
  { id: "off", label: msg("Hidden") },
];

const IDLE_PAUSE_MS = 30_000;

export interface PetSpriteAvatarProps {
  readonly petId: PetId;
  readonly pose?: PetPose | undefined;
  readonly flipX?: boolean | undefined;
  readonly size?: number | undefined;
}

export const PetSpriteAvatar = memo(function PetSpriteAvatar({
  petId,
  pose = "idle",
  flipX = false,
  size = 28,
}: PetSpriteAvatarProps) {
  const paths = useMemo(() => getPetSpriteColorPaths(petId, pose, flipX), [flipX, petId, pose]);
  const height = Math.round((size * PET_SPRITE_HEIGHT) / PET_SPRITE_WIDTH);

  return (
    <Svg
      width={size}
      height={height}
      viewBox={`0 0 ${PET_SPRITE_WIDTH} ${PET_SPRITE_HEIGHT}`}
      accessibilityElementsHidden
    >
      {paths.map((layer) => (
        <Path key={layer.color} d={layer.d} fill={layer.color} />
      ))}
    </Svg>
  );
});

const MicroEffectLayer = memo(function MicroEffectLayer({
  kind,
  x,
  y,
  scale,
}: {
  readonly kind: MicroEffectKind;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}) {
  const paths = useMemo(() => getMicroEffectColorPaths(kind), [kind]);
  return (
    <G transform={`translate(${x}, ${y}) scale(${scale})`}>
      {paths.map((layer) => (
        <Path key={layer.color} d={layer.d} fill={layer.color} />
      ))}
    </G>
  );
});

const PetSpriteLayer = memo(function PetSpriteLayer({
  petId,
  pose,
  flipX,
  x,
  y,
  scale,
}: {
  readonly petId: PetId;
  readonly pose: PetPose;
  readonly flipX: boolean;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}) {
  const paths = useMemo(() => getPetSpriteColorPaths(petId, pose, flipX), [flipX, petId, pose]);
  return (
    <G transform={`translate(${x}, ${y}) scale(${scale})`}>
      {paths.map((layer) => (
        <Path key={layer.color} d={layer.d} fill={layer.color} />
      ))}
    </G>
  );
});

export interface PixelPetLoopEngineLike {
  readonly step: (now: number) => void;
  readonly getSnapshot: (now: number) => PetStageRenderSnapshot;
  readonly needsAnimation: (now: number) => boolean;
  readonly nextWakeDelayMs: (now: number) => number | null;
}

export interface PixelPetLoopControllerDeps {
  readonly getEngine: () => PixelPetLoopEngineLike | null;
  readonly onSnapshot: (snapshot: PetStageRenderSnapshot) => void;
  readonly frameIntervalMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface PixelPetLoopController {
  readonly setActive: (active: boolean) => void;
  readonly schedule: () => void;
  readonly stop: () => void;
  readonly dispose: () => void;
  readonly hasActiveTimers: () => boolean;
}

export function shouldRunPixelPetLoop(input: {
  readonly active?: boolean | undefined;
  readonly appActive: boolean;
  readonly obscured?: boolean | undefined;
  readonly mode: PetMotionMode;
}): boolean {
  if (input.mode === "off" || input.obscured === true || input.active === false) {
    return false;
  }
  return input.appActive;
}

export function createPixelPetLoopController(
  deps: PixelPetLoopControllerDeps,
): PixelPetLoopController {
  const frameIntervalMs = deps.frameIntervalMs ?? MOBILE_FRAME_INTERVAL_MS;
  const now = deps.now ?? Date.now;
  let active = false;
  let disposed = false;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let wakeTimerId: ReturnType<typeof setTimeout> | null = null;
  let idleDeadline = 0;

  const clearTimers = () => {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (wakeTimerId !== null) {
      clearTimeout(wakeTimerId);
      wakeTimerId = null;
    }
  };

  const scheduleWake = (engine: PixelPetLoopEngineLike, atMs: number) => {
    const wakeDelay = engine.nextWakeDelayMs(atMs);
    if (wakeDelay !== null && atMs + wakeDelay < idleDeadline) {
      wakeTimerId = setTimeout(() => {
        wakeTimerId = null;
        scheduleFrames();
      }, wakeDelay);
    }
  };

  const scheduleFrames = () => {
    clearTimers();
    if (disposed || !active) {
      return;
    }
    const engine = deps.getEngine();
    if (!engine) {
      return;
    }

    const currentNow = now();
    if (currentNow >= idleDeadline) return;
    engine.step(currentNow);
    deps.onSnapshot(engine.getSnapshot(currentNow));

    if (engine.needsAnimation(currentNow)) {
      intervalId = setInterval(() => {
        if (disposed || !active) {
          clearTimers();
          return;
        }
        const currentEngine = deps.getEngine();
        if (!currentEngine) {
          clearTimers();
          return;
        }
        const tickNow = now();
        if (tickNow >= idleDeadline) {
          clearTimers();
          const snapshot = currentEngine.getSnapshot(tickNow);
          deps.onSnapshot({ ...snapshot, particles: [], bubble: null });
          return;
        }
        currentEngine.step(tickNow);
        deps.onSnapshot(currentEngine.getSnapshot(tickNow));
        if (!currentEngine.needsAnimation(tickNow)) {
          clearTimers();
          scheduleWake(currentEngine, tickNow);
        }
      }, frameIntervalMs);
      return;
    }

    scheduleWake(engine, currentNow);
  };

  const stop = () => {
    active = false;
    clearTimers();
  };

  return {
    setActive: (nextActive) => {
      if (nextActive && !disposed) active = true;
      else stop();
    },
    schedule: () => {
      idleDeadline = now() + IDLE_PAUSE_MS;
      scheduleFrames();
    },
    stop,
    dispose: () => {
      disposed = true;
      stop();
    },
    hasActiveTimers: () => intervalId !== null || wakeTimerId !== null,
  };
}

export interface PixelPetStageProps {
  /** 当前会话状态：空闲 / 思考 / 运行中 / 等待确认 / 报错 */
  readonly status: MobilePetSessionStatus;
  /** 模型提供方，用于映射当班小宠物阵营 */
  readonly provider?: string | null | undefined;
  /** 模型名称，用于映射当班小宠物阵营 */
  readonly model?: string | null | undefined;
  readonly instanceId?: string | null | undefined;
  /** 当前会话唯一键，用于避免切换会话时误触发庆祝动画 */
  readonly threadKey?: string | undefined;
  /** 最近一次运行状态（failed / interrupted / cancelled 不触发庆祝） */
  readonly latestRunStatus?: string | null | undefined;
  /** 当前外观主题（浅色/深色）；未传时自动读取系统外观 */
  readonly appearance?: MobileThemeAppearance | undefined;
  /** 移动端主题变量，用于让气泡、边框和阴影融入当前配色 */
  readonly themeVariables?: Partial<MobileThemeVariables> | undefined;
  /** 可选受控开关；未传时使用内置偏好状态 */
  readonly enabled?: boolean | undefined;
  /** 受控开关变化回调 */
  readonly onEnabledChange?: ((enabled: boolean) => void) | undefined;
  /** 可选受控运行模式（vivid / quiet / off） */
  readonly motionMode?: PetMotionMode | undefined;
  /** 运行模式变化回调 */
  readonly onMotionModeChange?: ((mode: PetMotionMode) => void) | undefined;
  /** 所在页面处于前台且获得焦点时为 true；失焦或离屏时暂停帧循环与定时器，默认 true */
  readonly active?: boolean | undefined;
  /** 页面被遮挡或退至后台时暂停渲染 */
  readonly obscured?: boolean | undefined;
  /** 是否在舞台右侧展示轻量设置入口，默认 true */
  readonly showControls?: boolean | undefined;
}

export const PixelPetStage = memo(function PixelPetStage(props: PixelPetStageProps) {
  const gt = useGT();
  const m = useMessages();
  const preferences = usePetPreferences();
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const appearance: MobileThemeAppearance = props.appearance ?? systemScheme;

  const reducedMotion = useReduceMotionEnabled();
  const appActive = useAppActive();
  const [stageWidth, setStageWidth] = useState(340);
  const [controlsOpen, setControlsOpen] = useState(false);

  const resolvedMode: PetMotionMode =
    props.motionMode !== undefined
      ? props.motionMode
      : props.enabled === false
        ? "off"
        : props.enabled === true && preferences.mode === "off"
          ? preferences.lastActiveMode
          : preferences.mode;

  const isOff = resolvedMode === "off";
  const effectiveMode = resolveEffectiveMotionMode(resolvedMode, reducedMotion);
  const isLoopActive = shouldRunPixelPetLoop({
    active: props.active,
    appActive,
    obscured: props.obscured,
    mode: resolvedMode,
  });

  const factionPetId = resolvePetFaction({
    provider: props.provider,
    model: props.model,
    instanceId: props.instanceId,
  });
  const onDutyPetId = resolveOnDutyPetId(factionPetId, preferences.enabledPets);

  const engineRef = useRef<PixelPetEngine | null>(null);
  const loopControllerRef = useRef<PixelPetLoopController | null>(null);

  const [snapshot, setSnapshot] = useState<PetStageRenderSnapshot>(() => ({
    stageWidth: 340,
    stageHeight: MOBILE_PET_STAGE_HEIGHT_PX,
    effectiveMode: "vivid",
    status: "idle",
    onDutyPetId: "fox",
    asleep: false,
    celebrating: false,
    actors: [],
    particles: [],
    bubble: null,
  }));

  const ensureEngine = useCallback(() => {
    if (engineRef.current === null) {
      engineRef.current = new PixelPetEngine(Date.now());
    }
    return engineRef.current;
  }, []);

  const ensureLoopController = useCallback(() => {
    if (loopControllerRef.current === null) {
      loopControllerRef.current = createPixelPetLoopController({
        getEngine: () => engineRef.current,
        onSnapshot: setSnapshot,
      });
    }
    return loopControllerRef.current;
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes pet frame and wake timers when the stage unmounts
  useEffect(() => {
    return () => {
      loopControllerRef.current?.dispose();
      loopControllerRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs imperative PixelPetEngine with session state and owns its active-gated frame and wake timers
  useEffect(() => {
    const engine = ensureEngine();
    const controller = ensureLoopController();
    const now = Date.now();
    engine.sync(
      {
        enabledPets: preferences.enabledPets,
        factionPetId,
        status: props.status,
        threadKey: props.threadKey ?? "default",
        latestRunStatus: props.latestRunStatus,
        mode: resolvedMode,
        reducedMotion,
        stageWidth,
      },
      now,
    );

    if (!isLoopActive) {
      controller.stop();
      if (appActive) setSnapshot(engine.getSnapshot(now));
      return;
    }

    controller.setActive(true);
    controller.schedule();
    return () => {
      controller.stop();
    };
  }, [
    appActive,
    ensureEngine,
    ensureLoopController,
    factionPetId,
    isLoopActive,
    preferences.enabledPets,
    props.latestRunStatus,
    props.status,
    props.threadKey,
    reducedMotion,
    resolvedMode,
    stageWidth,
  ]);

  if (isOff || props.obscured) {
    return null;
  }

  const handleLayout = (event: LayoutChangeEvent) => {
    const measured = Math.max(160, Math.round(event.nativeEvent.layout.width));
    if (measured !== stageWidth) {
      setStageWidth(measured);
    }
  };

  const handlePoke = (petId: PetId) => {
    const engine = ensureEngine();
    const now = Date.now();
    engine.pokePet(petId, now);
    if (isLoopActive) {
      ensureLoopController().schedule();
    } else {
      setSnapshot(engine.getSnapshot(now));
    }
  };

  const handlePetHead = (petId: PetId) => {
    const engine = ensureEngine();
    const now = Date.now();
    engine.petHead(petId, now);
    if (isLoopActive) {
      ensureLoopController().schedule();
    } else {
      setSnapshot(engine.getSnapshot(now));
    }
  };

  const handleFeed = (treat: PetTreatKind) => {
    const engine = ensureEngine();
    const now = Date.now();
    engine.feedPet(onDutyPetId, treat, now);
    setControlsOpen(false);
    if (isLoopActive) {
      ensureLoopController().schedule();
    } else {
      setSnapshot(engine.getSnapshot(now));
    }
  };

  const handleDismissBubble = () => {
    const engine = ensureEngine();
    engine.dismissBubble();
    if (isLoopActive) ensureLoopController().schedule();
  };

  const handleSelectMode = (nextMode: PetMotionMode) => {
    if (nextMode === "off") {
      setControlsOpen(false);
    }
    setPetMotionMode(nextMode);
    props.onMotionModeChange?.(nextMode);
    props.onEnabledChange?.(nextMode !== "off");
  };

  const shadowFill = appearance === "dark" ? "rgba(0, 0, 0, 0.34)" : "rgba(15, 23, 36, 0.12)";
  const bubbleBg =
    props.themeVariables?.["--color-card"] ?? (appearance === "dark" ? "#15171D" : "#FFFFFF");
  const bubbleBorder =
    props.themeVariables?.["--color-border"] ??
    (appearance === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 36, 0.09)");
  const bubbleText =
    props.themeVariables?.["--color-foreground"] ?? (appearance === "dark" ? "#F3F5F8" : "#111317");
  const controlBg =
    props.themeVariables?.["--color-grouped-card"] ??
    (appearance === "dark" ? "#191C22" : "rgba(15, 23, 36, 0.055)");

  const activeBubble = snapshot.bubble;
  const bubbleCenterX = activeBubble ? clampBubbleX(activeBubble.x, stageWidth) : 0;
  const bubbleLeft = Math.max(
    8,
    Math.min(
      stageWidth - MOBILE_BUBBLE_MAX_WIDTH_PX - 8,
      Math.round(bubbleCenterX - MOBILE_BUBBLE_MAX_WIDTH_PX / 2),
    ),
  );
  const bubbleBottom = activeBubble
    ? Math.max(24, MOBILE_PET_STAGE_HEIGHT_PX - Math.round(activeBubble.y))
    : 24;

  const showControls = props.showControls ?? true;

  return (
    <View className="w-full" onLayout={handleLayout}>
      {controlsOpen ? (
        <View
          className="mb-1.5 gap-2.5 rounded-2xl border p-3"
          style={{
            backgroundColor: bubbleBg,
            borderColor: bubbleBorder,
          }}
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground">
              {gt("Pixel pets · {name} on duty", { name: PET_METADATA[onDutyPetId].name })}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close pet settings")}
              onPress={() => setControlsOpen(false)}
              hitSlop={8}
              className="rounded-full p-1 active:opacity-60"
            >
              <SymbolView name="xmark" size={13} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>

          <View className="flex-row items-center gap-1.5">
            {MODE_OPTIONS.map((option) => {
              const selected = resolvedMode === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => handleSelectMode(option.id)}
                  className={cn(
                    "flex-1 items-center justify-center rounded-xl py-1.5 active:opacity-75",
                    selected ? "bg-primary" : "bg-subtle",
                  )}
                >
                  <AppText
                    textRole="caption"
                    className={cn(
                      "font-t3-medium",
                      selected ? "text-primary-foreground" : "text-foreground-muted",
                    )}
                  >
                    {m(option.label)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <View className="flex-row flex-wrap items-center gap-1.5">
            {ALL_PET_IDS.map((petId) => {
              const active = preferences.enabledPets.includes(petId);
              const meta = PET_METADATA[petId];
              return (
                <Pressable
                  key={petId}
                  accessibilityRole="button"
                  accessibilityLabel={gt("Toggle {name}", { name: meta.name })}
                  accessibilityState={{ selected: active }}
                  onPress={() => togglePetEnabled(petId)}
                  className={cn(
                    "flex-row items-center gap-1.5 rounded-xl border px-2 py-1 active:opacity-70",
                    active ? "border-primary/40 bg-subtle" : "border-border-subtle opacity-45",
                  )}
                >
                  <PetSpriteAvatar petId={petId} size={22} />
                  <AppText textRole="micro" className="font-t3-medium text-foreground">
                    {meta.name}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <View className="flex-row items-center gap-2">
            <Pressable
              accessibilityRole="button"
              onPress={() => handleFeed("donut")}
              className="flex-1 flex-row items-center justify-center gap-1 rounded-xl bg-subtle py-1.5 active:opacity-70"
            >
              <AppText textRole="caption" className="font-t3-medium text-foreground">
                {gt("Feed donut")}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleFeed("coffee")}
              className="flex-1 flex-row items-center justify-center gap-1 rounded-xl bg-subtle py-1.5 active:opacity-70"
            >
              <AppText textRole="caption" className="font-t3-medium text-foreground">
                {gt("Feed coffee")}
              </AppText>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View
        style={{ height: MOBILE_PET_STAGE_HEIGHT_PX }}
        className="relative w-full overflow-visible"
        accessibilityLabel={gt("Pixel pet stage, current mode: {mode}", { mode: effectiveMode })}
      >
        <Svg
          width={stageWidth}
          height={MOBILE_PET_STAGE_HEIGHT_PX}
          viewBox={`0 0 ${stageWidth} ${MOBILE_PET_STAGE_HEIGHT_PX}`}
          pointerEvents="none"
        >
          {snapshot.actors.map((actor) => {
            const questionSprite = MICRO_EFFECT_SPRITES.questionSign;
            return (
              <G key={actor.id}>
                <Rect
                  x={actor.drawX + 4}
                  y={MOBILE_PET_STAGE_HEIGHT_PX - 3}
                  width={MOBILE_PET_WIDTH_PX - 8}
                  height={2}
                  rx={1}
                  fill={shadowFill}
                />
                <PetSpriteLayer
                  petId={actor.id}
                  pose={actor.pose}
                  flipX={actor.flipX}
                  x={actor.drawX}
                  y={actor.drawY}
                  scale={MOBILE_PET_PIXEL_SIZE}
                />
                {actor.showQuestionSign ? (
                  <MicroEffectLayer
                    kind="questionSign"
                    x={actor.drawX + MOBILE_PET_WIDTH_PX - 3}
                    y={actor.drawY - questionSprite.height * 2 + 3}
                    scale={2}
                  />
                ) : null}
                {actor.showAngerMark ? (
                  <MicroEffectLayer
                    kind="anger"
                    x={actor.drawX + MOBILE_PET_WIDTH_PX - 5}
                    y={actor.drawY - 7}
                    scale={2}
                  />
                ) : null}
                {actor.showThinkingSpark ? (
                  <MicroEffectLayer
                    kind="spark"
                    x={actor.drawX + MOBILE_PET_WIDTH_PX - 2}
                    y={actor.drawY - 6}
                    scale={2}
                  />
                ) : null}
                {actor.showSleepZzz ? (
                  <>
                    <MicroEffectLayer
                      kind="zzzSmall"
                      x={actor.drawX + MOBILE_PET_WIDTH_PX - 3}
                      y={actor.drawY - 4}
                      scale={1.1}
                    />
                    <MicroEffectLayer
                      kind="zzzBig"
                      x={actor.drawX + MOBILE_PET_WIDTH_PX + 2}
                      y={actor.drawY - 11}
                      scale={1.1}
                    />
                  </>
                ) : null}
              </G>
            );
          })}

          {snapshot.particles.map((particle) => (
            <MicroEffectLayer
              key={particle.id}
              kind={particle.kind}
              x={particle.drawX}
              y={particle.drawY}
              scale={particle.pixelSize}
            />
          ))}
        </Svg>

        {snapshot.actors.map((actor) => {
          const meta = PET_METADATA[actor.id];
          return (
            <Pressable
              key={actor.id}
              accessibilityRole="button"
              accessibilityLabel={gt("{name} ({faction}), tap to poke, long press to pet", {
                name: meta.name,
                faction: meta.faction,
              })}
              onPress={() => handlePoke(actor.id)}
              onLongPress={() => handlePetHead(actor.id)}
              delayLongPress={320}
              hitSlop={6}
              style={{
                position: "absolute",
                left: actor.drawX,
                top: actor.drawY,
                width: MOBILE_PET_WIDTH_PX,
                height: MOBILE_PET_HEIGHT_PX,
              }}
            />
          );
        })}

        {activeBubble && !controlsOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={activeBubble.text}
            onPress={handleDismissBubble}
            style={{
              position: "absolute",
              left: bubbleLeft,
              bottom: bubbleBottom,
              width: MOBILE_BUBBLE_MAX_WIDTH_PX,
              alignItems: "center",
            }}
          >
            <View
              className="rounded-xl border px-2.5 py-1"
              style={{
                backgroundColor: bubbleBg,
                borderColor: bubbleBorder,
              }}
            >
              <AppText
                textRole="micro"
                numberOfLines={1}
                className="font-t3-medium"
                style={{ color: bubbleText }}
              >
                {activeBubble.text}
              </AppText>
            </View>
          </Pressable>
        ) : null}

        {showControls ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Open pixel pet controls")}
            onPress={() => setControlsOpen((open) => !open)}
            hitSlop={8}
            style={{
              position: "absolute",
              right: 4,
              bottom: 4,
              backgroundColor: appearance === "dark" ? "rgba(17, 32, 54, 0.85)" : controlBg,
              borderColor: appearance === "dark" ? "rgba(155, 205, 250, 0.17)" : bubbleBorder,
            }}
            className="h-7 w-7 items-center justify-center rounded-full border active:opacity-70"
          >
            <SymbolView
              name="slider.horizontal.3"
              size={13}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

export interface PixelPetTogglePillProps {
  readonly enabled?: boolean | undefined;
  readonly onToggle?: ((nextEnabled: boolean) => void) | undefined;
}

/** 轻量开关药丸，便于在输入框菜单或设置页重新唤醒被隐藏的像素小宠物 */
export function PixelPetTogglePill({ enabled, onToggle }: PixelPetTogglePillProps) {
  const gt = useGT();
  const preferences = usePetPreferences();
  const isEnabled = enabled ?? preferences.enabled;

  const handlePress = () => {
    const next = !isEnabled;
    setPixelPetEnabled(next);
    onToggle?.(next);
  };

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: isEnabled }}
      accessibilityLabel={gt("Pixel pets toggle")}
      onPress={handlePress}
      className={cn(
        "flex-row items-center gap-1.5 self-start rounded-full border px-3 py-1.5 active:opacity-75",
        isEnabled ? "border-primary/40 bg-subtle" : "border-border bg-card",
      )}
    >
      <PetSpriteAvatar petId="cat" size={20} />
      <AppText textRole="caption" className="font-t3-medium text-foreground">
        {isEnabled ? gt("Pixel pets on") : gt("Enable pixel pets")}
      </AppText>
    </Pressable>
  );
}
