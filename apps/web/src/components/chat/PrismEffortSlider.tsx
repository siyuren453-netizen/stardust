/* oxlint-disable shadcn/no-unknown-classes -- The optical prism slider uses the local prismEffort.css stylesheet. */
import {
  useEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { useUiText } from "~/i18n/useUiText";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { StardustMark } from "../sidebar/StardustMark";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GALAXY_EFFORT_LABELS, namedGalaxyEffortLevel } from "./galaxyEffortLevels";
import {
  PRISM_THUMB_PAD,
  mountPrismEffortMotion,
  playPrismChime,
  prismColorAtRatio,
  prismGlowAtRatio,
  type PrismMotionController,
} from "./prismEffortScene";
import "./prismEffort.css";

export interface PrismEffortOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly isDefault?: boolean | undefined;
}

export function resolvePrismEffortLabel(
  option: Pick<PrismEffortOption, "id" | "label"> | undefined,
  translate: (text: string) => string,
): string {
  if (!option) return "";
  const namedLevel = namedGalaxyEffortLevel(option.id);
  return translate(namedLevel === undefined ? option.label : GALAXY_EFFORT_LABELS[namedLevel]!);
}

export function PrismEffortSlider({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly PrismEffortOption[];
  value: string | undefined;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const ui = useUiText();
  const appearance = useRenderedAppearance();
  const foundIndex = options.findIndex((option) => option.id === value);
  const index = Math.max(
    0,
    foundIndex < 0 ? options.findIndex((option) => option.isDefault) : foundIndex,
  );
  const count = Math.max(1, options.length);
  const position = count <= 1 ? 0 : index / (count - 1);
  const choice = options[index];
  const text = resolvePrismEffortLabel(choice, ui);
  const label = ui("Reasoning effort");

  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const motionRef = useRef<PrismMotionController | null>(null);
  const dragBoundsRef = useRef<DOMRect | null>(null);
  const prevIndexRef = useRef(index);
  const initialStateRef = useRef({ position, index, count });
  const shiftTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the Canvas 2D optical prism scene for the slider lifecycle
  useEffect(() => {
    if (!hostRef.current) return;
    const init = initialStateRef.current;
    const scene = mountPrismEffortMotion(hostRef.current, init.position, init.index, init.count);
    motionRef.current = scene;
    return () => {
      if (shiftTimerRef.current !== null) window.clearTimeout(shiftTimerRef.current);
      scene.dispose();
      motionRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs external option updates into the imperative Canvas 2D scene
  useEffect(() => {
    const prev = prevIndexRef.current;
    prevIndexRef.current = index;
    if (!dragBoundsRef.current) {
      motionRef.current?.move(position, false, index, count);
    }
    if (prev !== index) {
      const up = index > prev;
      motionRef.current?.triggerShift(up);
      if (up && stageRef.current) {
        stageRef.current.dataset.shiftPop = "";
        if (shiftTimerRef.current !== null) window.clearTimeout(shiftTimerRef.current);
        shiftTimerRef.current = window.setTimeout(() => {
          if (stageRef.current) delete stageRef.current.dataset.shiftPop;
          shiftTimerRef.current = null;
        }, 110);
      }
    }
  }, [position, index, count]);

  function select(next: number, withSound = true) {
    if (disabled) return;
    const clamped = Math.min(options.length - 1, Math.max(0, next));
    const option = options[clamped];
    if (option && option.id !== value) {
      if (withSound) {
        playPrismChime(count <= 1 ? 0 : clamped / (count - 1), clamped > index);
      }
      onChange(option.id);
    }
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const rect = dragBoundsRef.current;
    if (!rect || count <= 1) return;
    const pad = Math.min(PRISM_THUMB_PAD, Math.max(14, rect.width * 0.14));
    const ratio = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left - pad) / Math.max(1, rect.width - pad * 2)),
    );
    const nearest = Math.round(ratio * (count - 1));
    motionRef.current?.move(ratio, true, nearest, count);
    select(nearest, true);
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (disabled || count <= 1) return;
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? -event.deltaY : event.deltaX;
    if (delta === 0) return;
    event.preventDefault();
    event.stopPropagation();
    select(index + (delta > 0 ? 1 : -1), true);
  }

  const accentColor = prismColorAtRatio(position);
  const accentGlow = prismGlowAtRatio(position, 0.8);

  return (
    <div
      className="pe"
      data-mode={appearance}
      ref={hostRef}
      onPointerEnter={() => motionRef.current?.wake()}
      onFocus={() => motionRef.current?.wake()}
    >
      <div className="pe-head">
        <span className="pe-title">
          <StardustMark className="pe-ico" />
          {label}
        </span>
        {choice?.description ? (
          <SharedTooltipTrigger render={<span className="pe-pill" />} label={choice.description}>
            <span
              aria-hidden="true"
              className="pe-dot"
              style={{ background: accentColor, boxShadow: `0 0 8px ${accentGlow}` }}
            />
            <span className="pe-val">{text}</span>
            {choice.isDefault ? <span className="pe-default-tag">{ui("Default")}</span> : null}
          </SharedTooltipTrigger>
        ) : (
          <span className="pe-pill">
            <span
              aria-hidden="true"
              className="pe-dot"
              style={{ background: accentColor, boxShadow: `0 0 8px ${accentGlow}` }}
            />
            <span className="pe-val">{text}</span>
            {choice?.isDefault ? <span className="pe-default-tag">{ui("Default")}</span> : null}
          </span>
        )}
      </div>

      <div
        ref={stageRef}
        className="pe-stage"
        style={{ "--pe-pos": position } as CSSProperties}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled || undefined}
        aria-valuemin={0}
        aria-valuemax={options.length - 1}
        aria-valuenow={index}
        aria-valuetext={text}
        data-effort-row
        data-effort-slider
        onWheel={handleWheel}
        onKeyDown={(event) => {
          if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
          const next =
            event.key === "ArrowRight" || event.key === "ArrowUp"
              ? index + 1
              : event.key === "ArrowLeft" || event.key === "ArrowDown"
                ? index - 1
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? options.length - 1
                    : null;
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          select(next, true);
        }}
        onPointerDown={(event) => {
          if (disabled || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.focus({ preventScroll: true });
          dragBoundsRef.current = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dataset.dragging = "";
          event.currentTarget.setPointerCapture(event.pointerId);
          movePointer(event);
        }}
        onPointerMove={(event) => {
          if (!disabled && event.currentTarget.hasPointerCapture(event.pointerId)) {
            movePointer(event);
          }
        }}
        onLostPointerCapture={(event) => {
          delete event.currentTarget.dataset.dragging;
          dragBoundsRef.current = null;
          motionRef.current?.move(position, false, index, count);
        }}
      >
        <canvas className="pe-canvas" aria-hidden="true" />
      </div>

      {options.length <= 6 ? (
        <div className="pe-ticks">
          {options.map((option, i) => {
            const stopRatio = count <= 1 ? 0 : i / (count - 1);
            const optionText = resolvePrismEffortLabel(option, ui);
            const active = i === index;
            const tooltip =
              option.description ?? (option.isDefault ? `${optionText} · ${ui("Default")}` : null);
            const buttonProps = {
              type: "button" as const,
              className: "pe-tick",
              tabIndex: -1,
              disabled,
              "data-active": active || undefined,
              style: {
                left: `calc(${PRISM_THUMB_PAD}px + (100% - ${PRISM_THUMB_PAD * 2}px) * ${stopRatio})`,
              },
              onMouseDown: (event: MouseEvent<HTMLButtonElement>) => event.preventDefault(),
              onClick: () => select(i, true),
            };
            const buttonContent = (
              <>
                {optionText}
                {option.isDefault ? <span className="pe-def-dot" aria-hidden="true" /> : null}
              </>
            );
            if (!tooltip) {
              return (
                <button key={option.id} {...buttonProps}>
                  {buttonContent}
                </button>
              );
            }
            return (
              <SharedTooltipTrigger
                key={option.id}
                render={<button {...buttonProps} />}
                label={tooltip}
                side="bottom"
              >
                {buttonContent}
              </SharedTooltipTrigger>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
