import { CheckIcon, Settings2Icon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { useErgonomicsPreferences } from "../ergonomicsPreferences";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import type { SessionPhase } from "~/types";

import {
  PET_FACTION_COPY_KEY,
  PET_MODE_HINT_KEY,
  PET_MODE_IDS,
  PET_MODE_LABEL_KEY,
  PET_NAME_COPY_KEY,
  usePetText,
  type PetCopyKey,
} from "./i18n/petText";
import {
  BUBBLE_MAX_WIDTH_PX,
  clampBubbleX,
  PET_HEIGHT_PX,
  PET_PIXEL_SIZE,
  PET_STAGE_HEIGHT_PX,
  PixelPetEngine,
  resolveEffectiveMotionMode,
  VIVID_FRAME_INTERVAL_MS,
  type PetBubbleState,
  type PetEngineSyncInput,
  type PetTreatKind,
} from "./petEngine";
import {
  ALL_PET_IDS,
  derivePetSessionActivity,
  resolveOnDutyPetId,
  resolvePetFaction,
  setPetMotionMode,
  togglePetEnabled,
  usePetPreferences,
  type PetId,
  type PetMotionMode,
  type PetThreadActivityInput,
} from "./petPreferences";
import {
  drawMicroEffect,
  drawPetSprite,
  MICRO_EFFECT_SPRITES,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  resolvePixelArtDpr,
  type MicroEffectKind,
} from "./petSprites";

const LONG_PRESS_MS = 350;
const DRAG_THRESHOLD_PX = 6;
const IDLE_PAUSE_MS = 30_000;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

interface PixelPetStageContentProps {
  readonly provider?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly instanceId?: string | null | undefined;
  readonly phase: SessionPhase;
  readonly activeThread?: PetThreadActivityInput | undefined;
  readonly pendingApprovalCount: number;
  readonly pendingUserInputCount: number;
  readonly isSendBusy: boolean;
  readonly threadKey: string;
  readonly obscured?: boolean;
}

interface ActivePointerGesture {
  readonly petId: PetId;
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  dragged: boolean;
  petted: boolean;
  longPressTimer: number | null;
}

interface ContextMenuState {
  readonly petId: PetId;
  readonly x: number;
  readonly y: number;
}

interface HitboxLayerItem {
  readonly id: PetId;
  readonly stackLevel: number;
  readonly zIndex: number;
}

function sameBubble(a: PetBubbleState | null, b: PetBubbleState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.petId === b.petId &&
    a.copyKey === b.copyKey &&
    Math.round(a.x) === Math.round(b.x) &&
    Math.round(a.y) === Math.round(b.y) &&
    a.expiresAt === b.expiresAt
  );
}

// Keeps imperative canvas, bounded interval scheduling, and performance.now() outside React render scopes.
class PixelPetStageController {
  private readonly engine: PixelPetEngine;
  private readonly onBubbleChange: (bubble: PetBubbleState | null) => void;
  private readonly onHitboxLayersChange: (layers: readonly HitboxLayerItem[]) => void;
  private canvas: HTMLCanvasElement | null = null;
  private hitboxes = new Map<PetId, HTMLDivElement>();
  private intervalId: number | null = null;
  private wakeTimer: number | null = null;
  private bubbleSyncTimer: number | null = null;
  private idlePauseTimer: number | null = null;
  private stageWidth = 560;
  private stageVisible = true;
  private windowFocused = typeof document !== "undefined" ? document.hasFocus() : true;
  private sessionRunning = false;
  private lastInteractionAt = performance.now();
  private idlePaused = false;
  private lastBubble: PetBubbleState | null = null;
  private lastHitboxLayerKey = "";

  constructor(
    onBubbleChange: (bubble: PetBubbleState | null) => void,
    onHitboxLayersChange: (layers: readonly HitboxLayerItem[]) => void,
  ) {
    this.engine = new PixelPetEngine(performance.now());
    this.onBubbleChange = onBubbleChange;
    this.onHitboxLayersChange = onHitboxLayersChange;
  }

  public setCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
  }

  public setHitbox(petId: PetId, node: HTMLDivElement | null): void {
    if (node) {
      this.hitboxes.set(petId, node);
    } else {
      this.hitboxes.delete(petId);
    }
  }

  public stopSchedulers(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.wakeTimer !== null) {
      window.clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    if (this.bubbleSyncTimer !== null) {
      window.clearTimeout(this.bubbleSyncTimer);
      this.bubbleSyncTimer = null;
    }
    if (this.idlePauseTimer !== null) {
      window.clearTimeout(this.idlePauseTimer);
      this.idlePauseTimer = null;
    }
  }

  public dispose(): void {
    this.stopSchedulers();
    this.canvas = null;
    this.hitboxes.clear();
  }

  private publishBubble(now: number): void {
    const nextBubble = this.engine.getActiveBubble(now);
    if (!sameBubble(this.lastBubble, nextBubble)) {
      this.lastBubble = nextBubble;
      this.onBubbleChange(nextBubble);
    }
  }

  private syncHitboxes(now: number): void {
    const rects = this.engine.getHitboxRects(now);
    for (const rect of rects) {
      const node = this.hitboxes.get(rect.id);
      if (!node) continue;
      node.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
      node.style.zIndex = String(rect.zIndex);
      node.dataset.dragging = rect.dragging ? "true" : "false";
      node.dataset.stackLevel = String(rect.stackLevel);
    }

    const layerKey = rects.map((rect) => `${rect.id}:${rect.stackLevel}:${rect.zIndex}`).join(",");
    if (layerKey !== this.lastHitboxLayerKey) {
      this.lastHitboxLayerKey = layerKey;
      this.onHitboxLayersChange(
        rects.map((rect) => ({
          id: rect.id,
          stackLevel: rect.stackLevel,
          zIndex: rect.zIndex,
        })),
      );
    }
  }

  private paintFrame(now: number): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const dpr = resolvePixelArtDpr();
    const targetWidth = Math.max(160, Math.round(this.stageWidth));
    const pixelW = Math.round(targetWidth * dpr);
    const pixelH = Math.round(PET_STAGE_HEIGHT_PX * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    this.engine.render(ctx, now, dpr);
    this.syncHitboxes(now);
  }

  private scheduleWakeTimer(now: number): void {
    const wakeDelay = this.engine.nextWakeDelayMs(now);
    if (wakeDelay !== null) {
      this.wakeTimer = window.setTimeout(() => {
        this.wakeTimer = null;
        this.schedule(true, true);
      }, wakeDelay);
    }
  }

  private isAnimationActive(): boolean {
    return this.stageVisible && this.windowFocused && document.visibilityState !== "hidden";
  }

  private scheduleIdlePause(now: number): void {
    if (this.sessionRunning) return;
    const remaining = this.lastInteractionAt + IDLE_PAUSE_MS - now;
    if (remaining <= 0) {
      this.idlePaused = true;
      this.stopSchedulers();
      return;
    }
    this.idlePauseTimer = window.setTimeout(() => {
      this.idlePauseTimer = null;
      this.scheduleIdlePause(performance.now());
    }, remaining);
  }

  private schedule(forceImmediatePaint: boolean, syncBubbleNow: boolean): void {
    this.stopSchedulers();
    if (!this.isAnimationActive() || this.idlePaused) {
      return;
    }

    const now = performance.now();
    this.scheduleIdlePause(now);
    if (this.idlePaused) return;
    this.engine.step(now);

    if (forceImmediatePaint) {
      this.paintFrame(now);
    }
    if (syncBubbleNow) {
      this.publishBubble(now);
    }

    if (this.engine.needsAnimation(now)) {
      this.intervalId = window.setInterval(() => {
        if (!this.isAnimationActive()) {
          this.stopSchedulers();
          return;
        }
        const tickNow = performance.now();
        this.engine.step(tickNow);
        this.paintFrame(tickNow);
        this.publishBubble(tickNow);
        if (!this.engine.needsAnimation(tickNow)) {
          if (this.intervalId !== null) {
            window.clearInterval(this.intervalId);
            this.intervalId = null;
          }
          this.scheduleWakeTimer(tickNow);
        }
      }, VIVID_FRAME_INTERVAL_MS);
      return;
    }

    this.scheduleWakeTimer(now);
  }

  public sync(input: PetEngineSyncInput, stageVisible: boolean): void {
    this.stageWidth = input.stageWidth;
    const wasStageVisible = this.stageVisible;
    this.stageVisible = stageVisible;
    const now = performance.now();
    const wasSessionRunning = this.sessionRunning;
    this.sessionRunning = input.sessionActivity === "running";
    if (
      this.engine.sync(input, now) ||
      wasSessionRunning !== this.sessionRunning ||
      (!wasStageVisible && stageVisible)
    ) {
      this.idlePaused = false;
      this.lastInteractionAt = now;
    }

    if (!stageVisible) {
      this.stopSchedulers();
      if (this.lastBubble !== null) {
        this.lastBubble = null;
        this.onBubbleChange(null);
      }
      return;
    }

    this.schedule(true, false);
    if (!this.isAnimationActive() || this.idlePaused) return;
    this.bubbleSyncTimer = window.setTimeout(() => {
      this.bubbleSyncTimer = null;
      this.publishBubble(performance.now());
    }, 0);
  }

  public handleVisibilityChange(): void {
    this.windowFocused = document.hasFocus();
    if (!this.isAnimationActive()) {
      this.stopSchedulers();
    } else {
      this.resume();
    }
  }

  public handleFocusChange(focused: boolean): void {
    if (this.windowFocused === focused) return;
    this.windowFocused = focused;
    if (!this.isAnimationActive()) {
      this.stopSchedulers();
    } else {
      this.resume();
    }
  }

  public handleUserInteraction(): void {
    if (!this.isAnimationActive()) return;
    if (this.idlePaused) {
      this.resume();
    } else if (!this.sessionRunning) {
      this.lastInteractionAt = performance.now();
    }
  }

  private resume(): void {
    this.idlePaused = false;
    this.lastInteractionAt = performance.now();
    this.schedule(true, true);
  }

  public poke(petId: PetId): void {
    const now = performance.now();
    this.engine.pokePet(petId, now);
    this.schedule(true, true);
  }

  public petHead(petId: PetId): void {
    const now = performance.now();
    this.engine.petHead(petId, now);
    this.schedule(true, true);
  }

  public feed(petId: PetId, treat: PetTreatKind): void {
    const now = performance.now();
    this.engine.feedPet(petId, treat, now);
    this.schedule(true, true);
  }

  public startDrag(petId: PetId): void {
    const now = performance.now();
    this.engine.startDrag(petId, now);
    this.schedule(true, true);
  }

  public moveDrag(petId: PetId, stageX: number, stageY: number): void {
    if (!this.isAnimationActive() || this.idlePaused) return;
    const now = performance.now();
    this.engine.moveDrag(petId, stageX, stageY, now);
    this.paintFrame(now);
  }

  public endDrag(petId: PetId): void {
    const now = performance.now();
    this.engine.endDrag(petId, now);
    this.schedule(true, true);
  }

  public dismissBubble(): void {
    this.engine.dismissBubble();
    this.lastBubble = null;
    this.onBubbleChange(null);
  }

  public getActorAnchor(petId: PetId): { readonly x: number; readonly y: number } | null {
    const actor = this.engine.getActor(petId);
    if (!actor) return null;
    return { x: actor.x, y: actor.y };
  }
}

function PetSpriteIcon({ petId }: { readonly petId: PetId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- draws the static pixel preview sprite into the imperative canvas context
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = resolvePixelArtDpr();
    const width = PET_SPRITE_WIDTH * PET_PIXEL_SIZE;
    const height = PET_SPRITE_HEIGHT * PET_PIXEL_SIZE;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    drawPetSprite(ctx, petId, "idle", 0, 0, PET_PIXEL_SIZE, false);
  }, [petId]);

  return (
    <canvas
      ref={canvasRef}
      width={PET_SPRITE_WIDTH * PET_PIXEL_SIZE}
      height={PET_SPRITE_HEIGHT * PET_PIXEL_SIZE}
      aria-hidden="true"
      className="h-5 w-8 shrink-0 [image-rendering:pixelated]"
    />
  );
}

function MicroSpriteIcon({ kind }: { readonly kind: MicroEffectKind }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sprite = MICRO_EFFECT_SPRITES[kind];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- draws the static pixel treat icon into the imperative canvas context
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = resolvePixelArtDpr();
    const scale = 2;
    const width = sprite.width * scale;
    const height = sprite.height * scale;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    drawMicroEffect(ctx, kind, 0, 0, scale);
  }, [kind, sprite.height, sprite.width]);

  return (
    <canvas
      ref={canvasRef}
      width={sprite.width * 2}
      height={sprite.height * 2}
      aria-hidden="true"
      className="size-3.5 shrink-0 [image-rendering:pixelated]"
    />
  );
}

export function PixelPetStage({
  overlayHost,
  ...props
}: PixelPetStageContentProps & { readonly overlayHost: HTMLElement | null }) {
  const canShowPet = useMediaQuery("sm");
  const preferences = usePetPreferences();
  return overlayHost && canShowPet && preferences.mode !== "off"
    ? createPortal(<PixelPetStageContent {...props} />, overlayHost)
    : null;
}

const PixelPetStageContent = memo(function PixelPetStageContent(props: PixelPetStageContentProps) {
  const t = usePetText();
  const preferences = usePetPreferences();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const isOff = preferences.mode === "off";
  const { performancePreset } = useErgonomicsPreferences();
  const effectiveMode = resolveEffectiveMotionMode(
    preferences.mode,
    reducedMotion,
    performancePreset === "quiet",
  );
  const stageVisible = !isOff && !props.obscured;

  const factionPetId = resolvePetFaction({
    provider: props.provider,
    model: props.model,
    instanceId: props.instanceId,
  });
  const onDutyPetId = resolveOnDutyPetId(factionPetId, preferences.enabledPets);
  const sessionActivity = derivePetSessionActivity({
    phase: props.phase,
    isSendBusy: props.isSendBusy,
    pendingApprovalCount: props.pendingApprovalCount,
    pendingUserInputCount: props.pendingUserInputCount,
    activeThread: props.activeThread,
  });
  const latestRunStatus = props.activeThread?.latestRun?.status ?? null;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageWidthRef = useRef<number>(560);
  const controllerRef = useRef<PixelPetStageController | null>(null);
  const canvasNodeRef = useRef<HTMLCanvasElement | null>(null);
  const hitboxNodeMapRef = useRef<Partial<Record<PetId, HTMLDivElement | null>>>({});
  const gestureRef = useRef<ActivePointerGesture | null>(null);

  const [stageWidth, setStageWidth] = useState(560);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [bubble, setBubble] = useState<PetBubbleState | null>(null);
  const [hitboxLayers, setHitboxLayers] = useState<readonly HitboxLayerItem[]>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks composer width via the shared ResizeObserver whenever the stage is mounted
  useLayoutEffect(() => {
    if (isOff) return;
    const node = stageRef.current;
    if (!node) return;
    const updateWidth = (next: number) => {
      const clamped = Math.max(160, Math.round(next));
      if (clamped !== stageWidthRef.current) {
        stageWidthRef.current = clamped;
        setStageWidth(clamped);
      }
    };
    const rect = node.getBoundingClientRect();
    if (rect.width > 0) {
      updateWidth(rect.width);
    }
    return observeResize(node, (entries) => {
      const entry = entries[0];
      if (!entry || entry.contentRect.width <= 0) return;
      updateWidth(entry.contentRect.width);
    });
  }, [isOff]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the imperative canvas controller lifecycle and disposes timers on unmount
  useEffect(() => {
    if (isOff) return;
    const controller = new PixelPetStageController(setBubble, setHitboxLayers);
    controller.setCanvas(canvasNodeRef.current);
    for (const petId of ALL_PET_IDS) {
      controller.setHitbox(petId, hitboxNodeMapRef.current[petId] ?? null);
    }
    controllerRef.current = controller;

    const cancelGesture = () => {
      const gesture = gestureRef.current;
      if (gesture === null) return;
      gestureRef.current = null;
      if (gesture.longPressTimer !== null) window.clearTimeout(gesture.longPressTimer);
      if (gesture.dragged) controller.endDrag(gesture.petId);
    };
    const handleVisibilityChange = () => {
      controller.handleVisibilityChange();
      if (document.visibilityState === "hidden") cancelGesture();
    };
    const handleWindowFocus = () => {
      controller.handleFocusChange(true);
    };
    const handleWindowBlur = () => {
      controller.handleFocusChange(false);
      cancelGesture();
    };
    const handleUserInteraction = () => {
      controller.handleUserInteraction();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("blur", handleWindowBlur);
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, handleUserInteraction, { capture: true, passive: true });
    }

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("blur", handleWindowBlur);
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, handleUserInteraction, true);
      }
      if (gestureRef.current?.longPressTimer != null) {
        window.clearTimeout(gestureRef.current.longPressTimer);
      }
      gestureRef.current = null;
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [isOff]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes session, model, preference, and width inputs into the imperative canvas controller
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setCanvas(canvasNodeRef.current);
    for (const petId of ALL_PET_IDS) {
      controller.setHitbox(petId, hitboxNodeMapRef.current[petId] ?? null);
    }
    controller.sync(
      {
        enabledPets: preferences.enabledPets,
        factionPetId,
        sessionActivity,
        threadKey: props.threadKey,
        latestRunStatus,
        mode: effectiveMode,
        reducedMotion,
        stageWidth,
      },
      stageVisible,
    );
  }, [
    factionPetId,
    latestRunStatus,
    preferences.enabledPets,
    effectiveMode,
    props.threadKey,
    reducedMotion,
    sessionActivity,
    stageVisible,
    stageWidth,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the right-click pet treat menu on outside pointer press or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-pet-context-menu="true"]')) {
        return;
      }
      setContextMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  if (isOff) {
    return null;
  }

  const handleModeSelect = (modeId: PetMotionMode) => {
    if (modeId === "off") {
      setSettingsOpen(false);
      setContextMenu(null);
    }
    setPetMotionMode(modeId);
  };

  const triggerFeed = (petId: PetId, treat: PetTreatKind) => {
    controllerRef.current?.feed(petId, treat);
    setContextMenu(null);
  };

  const clearGestureTimer = (gesture: ActivePointerGesture | null) => {
    if (gesture?.longPressTimer != null) {
      window.clearTimeout(gesture.longPressTimer);
      gesture.longPressTimer = null;
    }
  };

  const handlePetPointerDown = (petId: PetId, event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setContextMenu(null);
    event.currentTarget.setPointerCapture(event.pointerId);

    clearGestureTimer(gestureRef.current);
    const gesture: ActivePointerGesture = {
      petId,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      dragged: false,
      petted: false,
      longPressTimer: null,
    };
    gesture.longPressTimer = window.setTimeout(() => {
      if (gestureRef.current !== gesture || gesture.dragged) return;
      gesture.petted = true;
      gesture.longPressTimer = null;
      controllerRef.current?.petHead(petId);
    }, LONG_PRESS_MS);
    gestureRef.current = gesture;
  };

  const handlePetPointerMove = (petId: PetId, event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.petId !== petId || gesture.pointerId !== event.pointerId) return;
    if (gesture.petted) return;

    const dx = event.clientX - gesture.startClientX;
    const dy = event.clientY - gesture.startClientY;

    if (!gesture.dragged && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      clearGestureTimer(gesture);
      gesture.dragged = true;
      controllerRef.current?.startDrag(petId);
    }

    if (gesture.dragged) {
      const stageRect = stageRef.current?.getBoundingClientRect();
      if (!stageRect) return;
      const localX = event.clientX - stageRect.left;
      const localY = event.clientY - stageRect.top + PET_HEIGHT_PX / 2;
      controllerRef.current?.moveDrag(petId, localX, localY);
    }
  };

  const handlePetPointerEnd = (
    petId: PetId,
    event: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.petId !== petId || gesture.pointerId !== event.pointerId) return;
    clearGestureTimer(gesture);
    gestureRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (gesture.dragged) {
      controllerRef.current?.endDrag(petId);
      return;
    }

    if (!cancelled && !gesture.petted) {
      controllerRef.current?.poke(petId);
    }
  };

  const openPetContextMenu = (petId: PetId) => {
    const anchor = controllerRef.current?.getActorAnchor(petId) ?? null;
    const anchorX = anchor ? anchor.x : stageWidth / 2;
    const anchorY = anchor ? Math.max(24, anchor.y - PET_HEIGHT_PX - 8) : PET_STAGE_HEIGHT_PX - 28;
    setContextMenu({
      petId,
      x: Math.max(88, Math.min(stageWidth - 88, Math.round(anchorX))),
      y: Math.round(anchorY),
    });
  };

  const handlePetKeyDown = (petId: PetId, event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      openPetContextMenu(petId);
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    controllerRef.current?.poke(petId);
  };

  const renderBubbleText = (activeBubble: PetBubbleState): string => {
    if (activeBubble.copyKey === "Bubble handoff" && activeBubble.values?.nameKey) {
      const name = t(activeBubble.values.nameKey as PetCopyKey);
      return t("Bubble handoff", { name });
    }
    return t(activeBubble.copyKey, activeBubble.values);
  };

  const activeModeHint = PET_MODE_HINT_KEY[preferences.mode];

  const bubbleLeftPx = bubble ? clampBubbleX(bubble.x, stageWidth) : 0;
  const bubbleBottomPx = bubble ? Math.max(24, PET_STAGE_HEIGHT_PX - Math.round(bubble.y)) : 24;
  const bubbleNarrowMaxWidthPx =
    stageWidth < BUBBLE_MAX_WIDTH_PX + 16 ? Math.max(80, stageWidth - 16) : undefined;
  const contextMenuBottomPx = contextMenu ? Math.max(26, PET_STAGE_HEIGHT_PX - contextMenu.y) : 26;

  const layerById = new Map<PetId, HitboxLayerItem>();
  for (const layer of hitboxLayers) {
    layerById.set(layer.id, layer);
  }
  const orderedHitboxPets = [...preferences.enabledPets].sort((left, right) => {
    const leftZ = layerById.get(left)?.zIndex ?? 10;
    const rightZ = layerById.get(right)?.zIndex ?? 10;
    return leftZ - rightZ;
  });

  return (
    <div
      ref={stageRef}
      data-pixel-pet-stage="true"
      data-pet-mode={effectiveMode}
      className={cn(
        "pointer-events-none absolute inset-x-3 bottom-full z-20 h-[122px] select-none",
        props.obscured && "hidden",
      )}
    >
      {stageVisible ? (
        <>
          <canvas
            ref={(node) => {
              canvasNodeRef.current = node;
              controllerRef.current?.setCanvas(node);
            }}
            aria-hidden="true"
            className="pointer-events-none block size-full [image-rendering:pixelated]"
          />

          {orderedHitboxPets.map((petId) => {
            const label = t("Pet action aria", {
              name: t(PET_NAME_COPY_KEY[petId]),
              faction: t(PET_FACTION_COPY_KEY[petId]),
            });
            const layer = layerById.get(petId);
            const stackLevel = layer?.stackLevel ?? 0;
            const zIndex = layer?.zIndex ?? 10 + stackLevel;
            return (
              <div
                key={petId}
                ref={(node) => {
                  hitboxNodeMapRef.current[petId] = node;
                  controllerRef.current?.setHitbox(petId, node);
                }}
                role="button"
                tabIndex={0}
                aria-label={label}
                data-pixel-pet-hitbox={petId}
                data-stack-level={stackLevel}
                style={{ zIndex }}
                onPointerDown={(event) => handlePetPointerDown(petId, event)}
                onPointerMove={(event) => handlePetPointerMove(petId, event)}
                onPointerUp={(event) => handlePetPointerEnd(petId, event, false)}
                onPointerCancel={(event) => handlePetPointerEnd(petId, event, true)}
                onLostPointerCapture={(event) => handlePetPointerEnd(petId, event, true)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openPetContextMenu(petId);
                }}
                onKeyDown={(event) => handlePetKeyDown(petId, event)}
                className="pointer-events-auto absolute top-0 left-0 h-[30px] w-[48px] cursor-grab touch-none rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-[dragging=true]:cursor-grabbing"
              />
            );
          })}

          {bubble && !contextMenu ? (
            <button
              type="button"
              tabIndex={-1}
              data-pixel-pet-bubble="true"
              onClick={() => controllerRef.current?.dismissBubble()}
              style={{
                left: `${bubbleLeftPx}px`,
                bottom: `${bubbleBottomPx}px`,
                maxWidth:
                  bubbleNarrowMaxWidthPx !== undefined ? `${bubbleNarrowMaxWidthPx}px` : undefined,
              }}
              className="pointer-events-auto absolute z-30 max-w-[180px] -translate-x-1/2 cursor-pointer truncate rounded-md border border-border bg-popover px-2 py-0.5 text-2xs font-medium text-popover-foreground shadow-sm"
            >
              {renderBubbleText(bubble)}
            </button>
          ) : null}

          {contextMenu ? (
            <div
              data-pet-context-menu="true"
              role="menu"
              style={{
                left: `${contextMenu.x}px`,
                bottom: `${contextMenuBottomPx}px`,
              }}
              className="pointer-events-auto absolute z-40 flex -translate-x-1/2 flex-col gap-1 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
            >
              <div className="flex items-center gap-1.5 px-1.5 py-0.5">
                <PetSpriteIcon petId={contextMenu.petId} />
                <span className="text-xs font-medium">
                  {t(PET_NAME_COPY_KEY[contextMenu.petId])}
                </span>
              </div>
              <Separator />
              <div className="flex flex-col gap-0.5">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => triggerFeed(contextMenu.petId, "donut")}
                >
                  <MicroSpriteIcon kind="donut" />
                  <span>{t("Feed donut")}</span>
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => triggerFeed(contextMenu.petId, "coffee")}
                >
                  <MicroSpriteIcon kind="coffee" />
                  <span>{t("Feed coffee")}</span>
                </Button>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    setContextMenu(null);
                    setSettingsOpen(true);
                  }}
                >
                  <Settings2Icon />
                  <span>{t("Open stage settings")}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="pointer-events-auto absolute right-0 bottom-0.5 z-30 opacity-35 transition-opacity duration-150 pointer-coarse:opacity-55 hover:opacity-100 focus-within:opacity-100">
        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <PopoverTrigger
            render={
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={t("Pixel pet settings")}
                data-pixel-pet-settings-trigger="true"
              >
                <Settings2Icon />
              </Button>
            }
          />
          <PopoverPopup side="top" align="end" width="sm" padding="compact">
            <div className="flex flex-col gap-2.5 text-popover-foreground">
              <div className="flex items-center justify-between gap-2">
                <PopoverTitle>{t("Pixel pet stage")}</PopoverTitle>
                <Badge size="sm" variant="secondary">
                  {t(PET_NAME_COPY_KEY[onDutyPetId])}
                </Badge>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-2xs font-medium text-muted-foreground">
                  {t("Pet stage mode")}
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {PET_MODE_IDS.map((modeId) => {
                    const selected = preferences.mode === modeId;
                    return (
                      <Button
                        key={modeId}
                        size="xs"
                        variant={selected ? "default" : "outline"}
                        aria-pressed={selected}
                        onClick={() => handleModeSelect(modeId)}
                      >
                        <span>{t(PET_MODE_LABEL_KEY[modeId])}</span>
                      </Button>
                    );
                  })}
                </div>
                <p className="text-2xs text-muted-foreground">
                  {reducedMotion && preferences.mode === "vivid"
                    ? t("Reduced motion active")
                    : t(activeModeHint)}
                </p>
              </div>

              <Separator />

              <div className="flex flex-col gap-1">
                <span className="text-2xs font-medium text-muted-foreground">
                  {t("Active companions")}
                </span>
                <div className="flex flex-col gap-1">
                  {ALL_PET_IDS.map((petId) => {
                    const enabled = preferences.enabledPets.includes(petId);
                    const isLastEnabled = enabled && preferences.enabledPets.length <= 1;
                    const isOnDuty = enabled && onDutyPetId === petId;
                    return (
                      <button
                        key={petId}
                        type="button"
                        role="checkbox"
                        aria-checked={enabled}
                        disabled={isLastEnabled}
                        onClick={() => togglePetEnabled(petId)}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1 text-left transition-colors",
                          enabled
                            ? "bg-accent/40 text-popover-foreground hover:bg-accent/70"
                            : "bg-transparent text-muted-foreground hover:bg-accent/30",
                          isLastEnabled && "cursor-not-allowed opacity-75",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <PetSpriteIcon petId={petId} />
                          <span className="flex min-w-0 flex-col">
                            <span className="flex items-center gap-1.5 text-xs font-medium">
                              <span className="truncate">{t(PET_NAME_COPY_KEY[petId])}</span>
                              {isOnDuty ? (
                                <Badge size="sm" variant="secondary">
                                  {t("On duty")}
                                </Badge>
                              ) : null}
                            </span>
                            <span className="truncate text-2xs text-muted-foreground">
                              {t(PET_FACTION_COPY_KEY[petId])}
                            </span>
                          </span>
                        </span>
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded-sm border border-border",
                            enabled
                              ? "bg-primary text-primary-foreground"
                              : "bg-transparent text-transparent",
                          )}
                        >
                          <CheckIcon className="size-3" aria-hidden="true" />
                        </span>
                      </button>
                    );
                  })}
                </div>
                {preferences.enabledPets.length <= 1 ? (
                  <p className="text-2xs text-muted-foreground">{t("Keep at least one pet")}</p>
                ) : null}
              </div>

              <Separator />
              <div className="flex flex-col gap-1.5">
                <span className="text-2xs font-medium text-muted-foreground">
                  {t("Quick treats")}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => triggerFeed(onDutyPetId, "donut")}
                  >
                    <MicroSpriteIcon kind="donut" />
                    <span>{t("Feed donut")}</span>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => triggerFeed(onDutyPetId, "coffee")}
                  >
                    <MicroSpriteIcon kind="coffee" />
                    <span>{t("Feed coffee")}</span>
                  </Button>
                </div>
              </div>

              <p className="text-2xs text-muted-foreground">{t("Pet controls hint")}</p>
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    </div>
  );
});
