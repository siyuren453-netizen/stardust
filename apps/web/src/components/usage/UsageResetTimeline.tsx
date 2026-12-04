import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useGT } from "gt-react";
import {
  limitPoolId,
  quotaEarlyRunout,
  type LimitAccount,
  type LimitPool,
} from "@t3tools/shared/usageLimits";
import { readUiLocale, type UiLocale } from "~/i18n";
import { useUiText } from "~/i18n/useUiText";
import {
  quotaPanelText,
  useQuotaPanelText,
  type QuotaPanelTranslator,
} from "../../custom/i18n/quotaPanelText";
import { limitPoolTitles } from "./limitPoolTitle";
import {
  formatQuotaAccountIdentity,
  quotaRemainingTone,
  quotaWindowDisplayTitle,
} from "./quotaPanelPresentation";
import {
  pooledForecastWindow,
  quotaReadingStale,
  selectPoolAnchorReset,
  t3LimitWindows,
} from "./usageQuotaPresentation";

const LABEL_TIER_GAP = 8;
const LABEL_ABOVE_BASE_OFFSET = 13;
const LABEL_BELOW_BASE_OFFSET = 23;
const LABEL_TIER_STEP = 16;
const DEFAULT_NON_V9_ROW_HEIGHT = 68;
const DEFAULT_NON_V9_CENTER_OFFSET = 35;
const RESET_POINT_SPACING = 15;
const MIN_VISUAL_GAP_WIDTH = 16;

export function formatResetTimelineStamp(at: number, locale: string = readUiLocale()): string {
  const date = new Date(at);
  const day = date.toLocaleDateString(locale, { weekday: "short" });
  const time = date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${day} ${time}`;
}

export interface TimelineEvent {
  readonly key: string;
  readonly at: number;
  readonly kind: string;
  readonly label: string;
  readonly remaining: number;
  readonly account: LimitAccount;
  readonly runOut: number | null;
}

export interface TimelineLaneEvents {
  /** Key reset events rendered as dots & gaps on the timeline track. */
  readonly events: readonly TimelineEvent[];
  /** Full account-level reset events shown when the user opens row details. */
  readonly detailEvents: readonly TimelineEvent[];
}

export function buildResetTimelineEvents(
  pool: LimitPool,
  now: number,
  endAt: number,
  locale: UiLocale = readUiLocale(),
  qt: QuotaPanelTranslator = (key, values) => quotaPanelText(key, values, locale),
): TimelineLaneEvents {
  const groups = t3LimitWindows(pool);
  const multiAccount = pool.accounts.length > 1;
  const detailEvents: TimelineEvent[] = [];
  const trackEvents: TimelineEvent[] = [];

  for (const group of groups) {
    const label = quotaWindowDisplayTitle(group, undefined, locale, qt) ?? group.label;
    const poolForecastWindow = multiAccount ? pooledForecastWindow(group, now) : null;
    const poolRunOut = poolForecastWindow
      ? (quotaEarlyRunout(poolForecastWindow, now)?.runOutAt ?? null)
      : null;

    const groupMemberEvents: TimelineEvent[] = [];
    for (const member of group.members) {
      const at = Date.parse(member.window.resetsAt ?? "");
      if (!(at > now && at < endAt)) continue;
      const runOut = multiAccount
        ? poolRunOut
        : quotaReadingStale(member.account.limits, now)
          ? null
          : (quotaEarlyRunout(member.window, now)?.runOutAt ?? null);
      const event: TimelineEvent = {
        key: `${group.id}:${member.account.key}`,
        at,
        kind: member.window.kind,
        label,
        remaining: group.remainingPercent,
        account: member.account,
        runOut,
      };
      detailEvents.push(event);
      groupMemberEvents.push(event);
    }

    if (groupMemberEvents.length === 0) continue;

    if (!multiAccount) {
      trackEvents.push(...groupMemberEvents);
      continue;
    }

    // Multi-account pool: plot only the single key reset node per window kind
    // (earliest upcoming refill/reset within the 7-day range) so 8+ accounts
    // do not stack overlapping dots across the rail.
    const anchorReset = selectPoolAnchorReset(group, now, { ignoreStale: true });
    const anchorEvent =
      (anchorReset && anchorReset.at < endAt
        ? groupMemberEvents.find(
            (entry) =>
              entry.account.key === anchorReset.member.account.key && entry.at === anchorReset.at,
          )
        : undefined) ?? groupMemberEvents.toSorted((a, b) => a.at - b.at)[0]!;
    trackEvents.push(anchorEvent);
  }

  return {
    events: trackEvents.toSorted((a, b) => a.at - b.at),
    detailEvents: detailEvents.toSorted((a, b) => a.at - b.at),
  };
}

function groupResetPoints<T extends { readonly at: number }>(
  events: readonly T[],
  x: (at: number) => number,
  spacing = RESET_POINT_SPACING,
): T[][] {
  const points: T[][] = [];
  for (const event of events) {
    const last = points.at(-1);
    if (last && x(event.at) - x(last.at(-1)!.at) < spacing) {
      last.push(event);
    } else {
      points.push([event]);
    }
  }
  return points;
}

function estimateTimelineLabelWidth(text: string): number {
  let width = 14;
  for (const char of text) {
    width += char.charCodeAt(0) > 0x2e7f ? 11.5 : 6.8;
  }
  return Math.max(96, Math.ceil(width));
}

export interface TimelineLabelPlacementInput {
  readonly key: string;
  readonly eventX: number;
  readonly text: string;
}

export interface PlacedTimelineLabel {
  readonly key: string;
  readonly eventX: number;
  readonly textX: number;
  readonly right: boolean;
  readonly tier: number;
  readonly side: "above" | "below";
  readonly level: number;
  readonly dy: number;
  readonly spanStart: number;
  readonly spanEnd: number;
}

export interface TimelineLabelLayout {
  readonly items: readonly PlacedTimelineLabel[];
  readonly aboveLevels: number;
  readonly belowLevels: number;
}

export function layoutResetTimelineLabels(
  events: readonly TimelineLabelPlacementInput[],
  bounds: { readonly left: number; readonly width: number },
): TimelineLabelLayout {
  const rightEdge = bounds.left + bounds.width;
  const dayWidth = bounds.width / 7;
  const tiers: Array<Array<{ readonly start: number; readonly end: number }>> = [];
  let aboveLevels = 0;
  let belowLevels = 0;

  const items = events.map((entry): PlacedTimelineLabel => {
    const labelWidth = estimateTimelineLabelWidth(entry.text);
    const fitsRight = entry.eventX + 10 + labelWidth <= rightEdge - 4;
    const fitsLeft = entry.eventX - 10 - labelWidth >= bounds.left + 4;
    const dayIndex = Math.max(0, Math.min(6, Math.floor((entry.eventX - bounds.left) / dayWidth)));
    const dayRightEdge = bounds.left + (dayIndex + 1) * dayWidth;
    const nearDayBoundary =
      dayRightEdge - entry.eventX < dayWidth * 0.45 &&
      entry.eventX + 10 + labelWidth > dayRightEdge - 4;
    const right = !fitsRight || (nearDayBoundary && fitsLeft);
    const textX = right ? entry.eventX - 10 : entry.eventX + 10;
    const spanStart = right ? Math.max(bounds.left + 4, textX - labelWidth) : textX;
    const spanEnd = right ? textX : Math.min(rightEdge - 4, textX + labelWidth);

    let tier = 0;
    while (true) {
      const occupied = tiers[tier];
      const collides =
        occupied !== undefined &&
        occupied.some(
          (slot) => spanStart < slot.end + LABEL_TIER_GAP && spanEnd + LABEL_TIER_GAP > slot.start,
        );
      if (!collides) {
        if (occupied === undefined) {
          tiers[tier] = [{ start: spanStart, end: spanEnd }];
        } else {
          occupied.push({ start: spanStart, end: spanEnd });
        }
        break;
      }
      tier += 1;
    }

    const side = tier % 2 === 0 ? "above" : "below";
    const level = Math.floor(tier / 2);
    if (side === "above") {
      aboveLevels = Math.max(aboveLevels, level + 1);
    } else {
      belowLevels = Math.max(belowLevels, level + 1);
    }
    const dy =
      side === "above"
        ? -(LABEL_ABOVE_BASE_OFFSET + level * LABEL_TIER_STEP)
        : LABEL_BELOW_BASE_OFFSET + level * LABEL_TIER_STEP;

    return {
      key: entry.key,
      eventX: entry.eventX,
      textX,
      right,
      tier,
      side,
      level,
      dy,
      spanStart,
      spanEnd,
    };
  });

  return { items, aboveLevels, belowLevels };
}

export function resetTimelineGeometry(now: number, v9 = false) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const dates = Array.from({ length: 8 }, (_, i) => {
    const day = new Date(start);
    day.setDate(day.getDate() + i);
    return day.getTime();
  });
  const left = v9 ? 165 : 148;
  const width = v9 ? 850 : 916;
  const x = (at: number) => {
    let day = dates.findIndex((end, i) => i > 0 && at < end) - 1;
    if (day < 0) day = at < dates[0]! ? 0 : 6;
    const from = dates[day]!;
    const until = dates[day + 1]!;
    return left + ((day + (at - from) / (until - from)) / 7) * width;
  };
  return { dates, x, left, width };
}

export function UsageResetTimeline({
  pools,
  now,
  v9 = false,
  resetPreview = null,
  onOpenResetPool,
}: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly v9?: boolean;
  readonly resetPreview?: {
    readonly poolId: string;
    readonly fillsGap: boolean;
    readonly label: string;
  } | null;
  readonly onOpenResetPool?: ((poolId: string) => void) | undefined;
}) {
  const text = useUiText();
  const gt = useGT();
  const { locale, t: qt } = useQuotaPanelText();
  const id = useId();
  const gapLabel = (milliseconds: number) => {
    if (milliseconds >= 86_400_000) {
      const count = Math.round(milliseconds / 86_400_000);
      return text(
        count === 1 ? "About {count} day without quota" : "About {count} days without quota",
        { count },
      );
    }
    const count = Math.max(1, Math.round(milliseconds / 3_600_000));
    return text(
      count === 1 ? "About {count} hour without quota" : "About {count} hours without quota",
      { count },
    );
  };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRow = useRef<SVGGElement | null>(null);
  const detail = useRef<HTMLDivElement | null>(null);
  const showCard = useRef<HTMLButtonElement | null>(null);
  const detailId = `${id}-reset-detail`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listen for document dismissal only while a reset detail is open.
  useEffect(() => {
    if (selectedId === null) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !selectedRow.current?.contains(target) &&
        !detail.current?.contains(target)
      ) {
        setSelectedId(null);
      }
    };
    const dismissOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const row = selectedRow.current;
      if (!row?.isConnected) return;
      event.preventDefault();
      event.stopPropagation();
      setSelectedId(null);
      row.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [selectedId]);
  const { dates, x, left, width } = resetTimelineGeometry(now, v9);
  const stamp = (at: number) => formatResetTimelineStamp(at, locale);
  const titles = limitPoolTitles(pools);
  const lanes = pools
    .map((pool) => {
      const built = buildResetTimelineEvents(pool, now, dates[7]!, locale, qt);
      return {
        pool,
        name: titles.get(limitPoolId(pool)) ?? String(pool.driver),
        events: built.events,
        detailEvents: built.detailEvents,
      };
    })
    .filter((lane) => lane.events.length > 0);
  if (!lanes.length) return null;

  const viewWidth = v9 ? 1040 : 1080;
  const v9RowHeight = 56;
  const v9FirstRow = 60;
  const preliminaryRows = lanes.map((lane, index) => {
    const gaps = lane.events.filter((event) => event.runOut !== null && event.runOut < event.at);
    const gap = v9
      ? gaps.toSorted((a, b) => b.at - b.runOut! - (a.at - a.runOut!))[0]
      : gaps.toSorted((a, b) => a.runOut! - b.runOut!)[0];
    const primary = lane.events.find((event) => event.kind === "weekly") ?? lane.events.at(-1)!;
    const anchor = gap ?? primary;
    const hasGap = Boolean(gap && (!v9 || gap.at > Math.max(now, gap.runOut!) + 1_800_000));
    const title =
      v9 && lane.pool.driver !== "antigravity" ? `${lane.name} · ${anchor.label}` : lane.name;
    const laneId = limitPoolId(lane.pool);
    const points = groupResetPoints(lane.events, x).map((events) => ({
      ...events[0]!,
      at: events.includes(anchor) ? anchor.at : events[0]!.at,
      label: [...new Set(events.map((event) => event.label))].join(" / "),
    }));

    if (v9) {
      const y = v9FirstRow + index * v9RowHeight;
      return {
        ...lane,
        points,
        laneId,
        y,
        rowTop: y - v9RowHeight / 2,
        rowHeight: v9RowHeight,
        rowBottom: y + v9RowHeight / 2,
        anchor,
        gap,
        hasGap,
        title,
        labelLayout: null as TimelineLabelLayout | null,
        extraAbove: 0,
      };
    }

    const labelLayout = layoutResetTimelineLabels(
      points.map((event) => ({
        key: event.key,
        eventX: x(event.at),
        text: `${stamp(event.at)} · ${event.label}`,
      })),
      { left, width },
    );
    const extraAbove = Math.max(0, labelLayout.aboveLevels - 1) * LABEL_TIER_STEP;
    const extraBelow = Math.max(0, labelLayout.belowLevels - 1) * LABEL_TIER_STEP;
    const laneRowHeight = DEFAULT_NON_V9_ROW_HEIGHT + extraAbove + extraBelow;
    return {
      ...lane,
      points,
      laneId,
      y: 0,
      rowTop: 0,
      rowHeight: laneRowHeight,
      rowBottom: laneRowHeight,
      anchor,
      gap,
      hasGap,
      title,
      labelLayout,
      extraAbove,
    };
  });
  let cursorY = 44;
  const rows: Array<(typeof preliminaryRows)[number]> = [];
  for (const row of preliminaryRows) {
    if (v9) {
      rows.push(row);
      continue;
    }
    const rowTop = cursorY;
    const y = rowTop + DEFAULT_NON_V9_CENTER_OFFSET + row.extraAbove;
    const rowBottom = rowTop + row.rowHeight;
    cursorY = rowBottom;
    rows.push({
      ...row,
      y,
      rowTop,
      rowBottom,
    });
  }
  const height = v9 ? Math.max(140, 72 + lanes.length * v9RowHeight) : cursorY + 10;
  const selected = rows.find((row) => row.laneId === selectedId);

  const rowProps = (lane: (typeof rows)[number]) => {
    const expanded = selectedId === lane.laneId;
    const toggle = (row: SVGGElement) => {
      selectedRow.current = row;
      setSelectedId((current) => (current === lane.laneId ? null : lane.laneId));
    };
    return {
      "data-timeline-lane": lane.laneId,
      role: "button",
      tabIndex: 0,
      "aria-label": `${lane.name} · ${[...new Set(lane.events.map((event) => stamp(event.at)))].join(" · ")}`,
      "aria-expanded": expanded,
      "aria-controls": expanded ? detailId : undefined,
      onClick: (event: MouseEvent<SVGGElement>) => toggle(event.currentTarget),
      onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!event.repeat) toggle(event.currentTarget);
        }
        if (event.key === "Tab" && !event.shiftKey && expanded) {
          event.preventDefault();
          showCard.current?.focus();
        }
      },
    };
  };
  const detailPopover = selected ? (
    <div
      key={selected.laneId}
      id={detailId}
      ref={detail}
      data-timeline-detail
      role="group"
      aria-label={selected.title}
      style={{
        left: `clamp(var(--timeline-detail-inset), calc(${(x(selected.anchor.at) / viewWidth) * 100}% - 30px), calc(100% - var(--timeline-detail-width) - var(--timeline-detail-inset)))`,
        top: `${((selected.rowBottom + 1) / height) * 100}%`,
      }}
    >
      <h4>{selected.title}</h4>
      {groupResetPoints(selected.detailEvents, (at) => Math.floor(at / 60_000), 1).map((events) => {
        const labels = [...new Set(events.map((event) => event.label))].join(" / ");
        const accounts = [...new Map(events.map(({ account }) => [account.key, account])).values()];
        const names = accounts.map((account) =>
          account.displayName
            ? formatQuotaAccountIdentity({
                displayName: account.displayName,
                email: account.email,
                plan: account.plan,
                driverLabel: selected.name,
                fallbackKey: account.key,
              }).name
            : `${selected.name} ${selected.pool.accounts.indexOf(account) + 1}`,
        );
        const event = events[0]!;
        return (
          <div key={event.at} className="usage-timeline-detail-event">
            <i
              aria-hidden="true"
              data-gap={
                (selected.hasGap &&
                  selected.gap !== undefined &&
                  events.some(
                    (entry) => entry.at === selected.gap?.at && entry.kind === selected.gap?.kind,
                  )) ||
                undefined
              }
            />
            <span>
              {text("{percent}% remaining · {window} · resets {time}", {
                window: labels,
                percent: Math.round(Math.min(...events.map((entry) => entry.remaining))),
                time: stamp(event.at),
              })}
              {selected.pool.accounts.length > 1 ? (
                <small className="block text-muted-foreground">{names.join(" · ")}</small>
              ) : null}
            </span>
          </div>
        );
      })}
      {selected.hasGap && selected.gap?.runOut != null ? (
        <div className="usage-timeline-detail-gap">
          {gapLabel(selected.gap.at - selected.gap.runOut)}
        </div>
      ) : null}
      <button
        type="button"
        ref={showCard}
        onKeyDown={(event) => {
          if (event.key === "Tab" && event.shiftKey) {
            event.preventDefault();
            selectedRow.current?.focus({ preventScroll: true });
          }
        }}
        onClick={() =>
          document.getElementById(`usage-limit-${selected.laneId}`)?.scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "instant"
              : "smooth",
            block: "nearest",
          })
        }
      >
        {gt("Show card above ↑")}
      </button>
    </div>
  ) : null;
  const hint = qt("Click a row for details");

  if (v9) {
    const L = left;
    const R = left + width;
    const W = width;
    const nowX = x(now);

    return (
      <div data-reset-calendar data-lv9="gantt-wrap">
        <div data-lv9="card-title">
          <span>{text("Resets this week")}</span>
          <span data-lv9="sub">{text("Dots show resets. Stripes show time without quota.")}</span>
        </div>
        <div className="sr-only" role="status" data-usage-readout>
          {hint}
        </div>
        <div className="usage-timeline-chart">
          <svg
            data-lv9="gantt-svg"
            viewBox={`0 0 ${viewWidth} ${height}`}
            role="group"
            aria-label={text("Quota resets over the next seven days")}
          >
            <defs>
              <pattern
                id={id}
                width="7"
                height="7"
                patternTransform="rotate(45)"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="7"
                  stroke="var(--v9-red, var(--destructive))"
                  strokeWidth="2"
                  opacity="0.45"
                />
              </pattern>
            </defs>
            <rect
              x={L}
              y={24}
              width={W / 7}
              height={rows.length * v9RowHeight + 14}
              rx={8}
              fill="var(--fg, var(--foreground))"
              opacity="0.04"
            />
            {dates.slice(0, 7).map((at, i) => {
              const colX = L + (i / 7) * W;
              const wd = new Date(at).toLocaleDateString(readUiLocale(), { weekday: "short" });
              return (
                <g key={at}>
                  <line
                    x1={colX}
                    y1={24}
                    x2={colX}
                    y2={rows.length * v9RowHeight + 36}
                    stroke="var(--hair, var(--border))"
                  />
                  <text
                    x={colX + W / 14}
                    y={16}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight={i === 0 ? 700 : 500}
                    fill={
                      i === 0
                        ? "var(--fg, var(--foreground))"
                        : "var(--fg-3, var(--muted-foreground))"
                    }
                  >
                    {i === 0 ? `${wd}(${text("Today")})` : wd}
                  </text>
                </g>
              );
            })}
            <line
              data-timeline-now
              x1={nowX}
              y1={24}
              x2={nowX}
              y2={rows.length * v9RowHeight + 36}
              stroke="var(--ac, var(--primary))"
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />
            <rect
              x={nowX - 18}
              y={21}
              width={36}
              height={16}
              rx={8}
              fill="var(--ac, var(--primary))"
            />
            <text
              x={nowX}
              y={32.5}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill="var(--v9-on-ac, var(--primary-foreground))"
            >
              {text("Now")}
            </text>
            {rows.map((lane) => {
              const { laneId, title, y, gap: gapEvent, hasGap, anchor: main } = lane;
              const runAt =
                hasGap && gapEvent?.runOut != null ? Math.max(now, gapEvent.runOut) : main.at;
              const runX = x(runAt);
              const resX = x(main.at);
              const laneCol = hasGap
                ? "var(--v9-red, var(--destructive))"
                : "var(--v9-green, var(--success))";
              const hasResetCredits = lane.pool.accounts.some(
                (account) =>
                  account.redeem && (account.limits.resetCredits?.availableCount ?? 0) > 0,
              );
              const showPreview = Boolean(
                resetPreview && resetPreview.poolId === laneId && resetPreview.fillsGap && hasGap,
              );
              return (
                <g key={laneId} {...rowProps(lane)}>
                  <rect
                    data-timeline-row-hit
                    x={-6}
                    y={lane.rowTop}
                    width={viewWidth + 12}
                    height={lane.rowHeight}
                    rx={10}
                  />
                  <text
                    x={L - 14}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="12"
                    fontWeight={550}
                    fill="var(--fg, var(--foreground))"
                  >
                    {title}
                  </text>
                  <rect
                    x={L}
                    y={y - 7}
                    width={W}
                    height={14}
                    rx={7}
                    fill="var(--fill, var(--muted))"
                  />
                  <rect
                    x={nowX}
                    y={y - 7}
                    width={Math.max(8, runX - nowX)}
                    height={14}
                    rx={7}
                    fill={laneCol}
                    opacity={0.86}
                  />
                  {hasGap && gapEvent && gapEvent.runOut !== null ? (
                    <>
                      <rect
                        data-timeline-gap
                        x={runX}
                        y={y - 7}
                        width={Math.max(0, resX - runX)}
                        height={14}
                        rx={4}
                        fill={`url(#${id})`}
                        stroke="var(--v9-red, var(--destructive))"
                        strokeWidth="0.8"
                        strokeDasharray="3 2"
                        opacity={showPreview ? 0.28 : 1}
                      />
                      {(() => {
                        const v9GapMidX = (runX + resX) / 2;
                        const v9NearNow = v9GapMidX - 48 < nowX + 8;
                        const v9NearRight = v9GapMidX + 48 > left + W - 6;
                        const v9GapAnchor: "start" | "middle" | "end" = v9NearNow
                          ? "start"
                          : v9NearRight
                            ? "end"
                            : "middle";
                        const v9GapX = v9NearNow
                          ? nowX + 8
                          : v9NearRight
                            ? left + W - 6
                            : v9GapMidX;
                        return showPreview && resetPreview ? (
                          <>
                            <rect
                              data-timeline-gap-preview
                              x={runX}
                              y={y - 7}
                              width={Math.max(8, resX - runX)}
                              height={14}
                              rx={5}
                              fill="var(--v9-green, var(--success))"
                              fillOpacity="0.28"
                              stroke="var(--v9-green, var(--success))"
                              strokeWidth="1.6"
                              strokeDasharray="4 3"
                            />
                            <text
                              x={v9GapX}
                              y={y - 12}
                              textAnchor={v9GapAnchor}
                              fontSize="10.5"
                              fontWeight="680"
                              fill="var(--ok, var(--success-foreground))"
                            >
                              {text("Preview: fill gap with {label}", {
                                label: resetPreview.label,
                              })}
                            </text>
                          </>
                        ) : (
                          <text
                            data-timeline-gap-label
                            x={v9GapX}
                            y={y - 12}
                            textAnchor={v9GapAnchor}
                            fontSize="10.5"
                            fontWeight="650"
                            fill="var(--bad, var(--destructive))"
                          >
                            {gapLabel(gapEvent.at - gapEvent.runOut)}
                          </text>
                        );
                      })()}
                      {hasResetCredits && onOpenResetPool ? (
                        <g
                          data-timeline-rc-trigger={laneId}
                          style={{ cursor: "pointer" }}
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenResetPool(laneId);
                          }}
                        >
                          <circle
                            cx={runX}
                            cy={y}
                            r={7.5}
                            fill="var(--surface, var(--card))"
                            stroke="var(--warn, var(--warning-foreground))"
                            strokeWidth="2"
                          />
                          <circle
                            cx={runX}
                            cy={y}
                            r={3}
                            fill="var(--warn, var(--warning-foreground))"
                          />
                          <title>
                            {text("Click to choose a reset credit for {provider}", {
                              provider: lane.name,
                            })}
                          </title>
                        </g>
                      ) : null}
                    </>
                  ) : null}
                  <rect
                    x={resX}
                    y={y - 5}
                    width={Math.max(8, R - resX)}
                    height={10}
                    rx={5}
                    fill={laneCol}
                    opacity="0.22"
                  />
                  {(lane.pool.driver === "codex" ? lane.points : [main]).map((point) => (
                    <circle
                      key={point.key}
                      data-reset-point
                      data-reset-at={point.at}
                      cx={x(point.at)}
                      cy={y}
                      r={6}
                      fill="var(--surface, var(--card))"
                      stroke={laneCol}
                      strokeWidth="2.5"
                    />
                  ))}
                </g>
              );
            })}
          </svg>
          {detailPopover}
        </div>
      </div>
    );
  }

  const nowX = x(now);
  const nowLabelRight = nowX > left + width - 96;
  const leftClipId = `${id}-left`;

  return (
    <div data-reset-calendar className="usage-reset-timeline-wrap col-span-full">
      <section data-usage-card className="usage-reset-timeline">
        <div className="usage-reset-timeline-head">
          <h2>{text("Resets this week")}</h2>
          <span>{text("Dots show resets. Stripes show time without quota.")}</span>
        </div>
        <div className="sr-only" role="status" data-usage-readout>
          {hint}
        </div>
        <div className="usage-timeline-chart">
          <svg
            viewBox={`0 0 ${viewWidth} ${height}`}
            role="group"
            aria-label={text("Quota resets over the next seven days")}
          >
            <defs>
              <clipPath id={leftClipId}>
                <rect x={0} y={0} width={left - 12} height={height} />
              </clipPath>
              <pattern
                id={id}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="6" height="6" fill="var(--usage-gap-bg, var(--muted))" />
                <line
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="6"
                  stroke="var(--destructive)"
                  strokeWidth="1.3"
                  opacity=".5"
                />
              </pattern>
            </defs>
            {dates.slice(0, 7).map((at, i) => (
              <g key={at}>
                {i === 0 ? (
                  <rect
                    data-timeline-today
                    x={left}
                    y={0}
                    width={width / 7}
                    height={height - 4}
                    rx={6}
                    fill="var(--usage-today, color-mix(in srgb, var(--foreground) 3%, var(--card)))"
                  />
                ) : (
                  <line
                    x1={x(at)}
                    x2={x(at)}
                    y1={40}
                    y2={height - 4}
                    stroke="var(--usage-grid, var(--border))"
                  />
                )}
                <text
                  x={x(at) + 8}
                  y={16}
                  fontSize={11}
                  fontWeight={i === 0 ? 600 : 500}
                  fill={i === 0 ? "var(--foreground)" : "var(--muted-foreground)"}
                >
                  {i === 0
                    ? text("Today")
                    : new Date(at).toLocaleDateString(readUiLocale(), { weekday: "short" })}
                  <tspan dx={5} opacity={0.72} fontWeight={500}>
                    {new Date(at).toLocaleDateString(readUiLocale(), {
                      month: "numeric",
                      day: "numeric",
                    })}
                  </tspan>
                </text>
              </g>
            ))}
            <line
              x1={left}
              x2={left + width}
              y1={38}
              y2={38}
              stroke="var(--usage-grid, var(--border))"
            />
            <line
              data-timeline-now
              x1={nowX}
              x2={nowX}
              y1={38}
              y2={height - 4}
              stroke="var(--usage-now, color-mix(in srgb, var(--foreground) 45%, var(--card)))"
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
            <text
              x={nowX + (nowLabelRight ? -6 : 6)}
              y={32}
              textAnchor={nowLabelRight ? "end" : "start"}
              fontSize={10.5}
              fontWeight={500}
              fill="var(--muted-foreground)"
            >
              {text("Now")}{" "}
              {new Date(now).toLocaleTimeString(readUiLocale(), {
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
              })}
            </text>
            {rows.map((lane, rowIndex) => {
              const { laneId, y: cy, gap: early, labelLayout } = lane;
              const minRemaining = Math.round(Math.min(...lane.events.map((e) => e.remaining)));
              const tone = quotaRemainingTone(minRemaining);
              const barColor =
                tone === "critical"
                  ? "var(--destructive)"
                  : tone === "warning"
                    ? "var(--warning)"
                    : "var(--success)";
              const placedLabels = labelLayout?.items ?? [];
              const placedEvents = lane.points.map((event, index) => ({
                event,
                placement: placedLabels[index]!,
              }));
              const belowLevels = labelLayout?.belowLevels ?? 0;
              const gapLabelY =
                belowLevels === 0
                  ? cy + 23
                  : cy + LABEL_BELOW_BASE_OFFSET + (belowLevels - 1) * LABEL_TIER_STEP + 15;
              const hasResetCredits = lane.pool.accounts.some(
                (account) =>
                  account.redeem && (account.limits.resetCredits?.availableCount ?? 0) > 0,
              );
              const showPreview = Boolean(
                resetPreview && resetPreview.poolId === laneId && resetPreview.fillsGap && early,
              );
              const rawGapStartX =
                early && early.runOut !== null ? x(Math.max(now, early.runOut)) : 0;
              const rawGapEndX = early && early.runOut !== null ? x(early.at) : 0;
              const rawGapWidth = Math.max(0, rawGapEndX - rawGapStartX);
              const gapStartX =
                early && early.runOut !== null
                  ? rawGapWidth < MIN_VISUAL_GAP_WIDTH
                    ? Math.max(nowX, rawGapEndX - MIN_VISUAL_GAP_WIDTH)
                    : rawGapStartX
                  : 0;
              const gapWidth =
                early && early.runOut !== null
                  ? Math.max(
                      Math.min(MIN_VISUAL_GAP_WIDTH, Math.max(10, rawGapEndX - nowX)),
                      rawGapEndX - gapStartX,
                    )
                  : 0;
              const gapEndX = gapStartX + gapWidth;
              const gapMidX = (gapStartX + gapEndX) / 2;
              const gapLabelNearNow = gapMidX - 52 < nowX + 8;
              const gapLabelNearRight = gapMidX + 52 > left + width - 6;
              const gapLabelAnchor: "start" | "middle" | "end" = gapLabelNearNow
                ? "start"
                : gapLabelNearRight
                  ? "end"
                  : "middle";
              const gapLabelX = gapLabelNearNow
                ? nowX + 8
                : gapLabelNearRight
                  ? left + width - 6
                  : Math.max(left + 64, Math.min(left + width - 72, gapMidX));
              const activeTrackEndX =
                early && early.runOut !== null ? gapStartX : x(lane.events.at(-1)!.at);
              const activeTrackWidth = Math.max(0, activeTrackEndX - nowX);
              return (
                <g key={laneId} {...rowProps(lane)}>
                  <title>{hint}</title>
                  {rowIndex > 0 ? (
                    <line
                      x1={0}
                      x2={viewWidth}
                      y1={lane.rowTop}
                      y2={lane.rowTop}
                      stroke="var(--usage-row-divider, var(--border))"
                    />
                  ) : null}
                  <rect
                    data-timeline-row-hit
                    x={0}
                    y={lane.rowTop + 2}
                    width={viewWidth}
                    height={lane.rowHeight - 4}
                    rx={8}
                  />
                  <g clipPath={`url(#${leftClipId})`}>
                    <text
                      x={6}
                      y={cy - 4}
                      fontSize={12.5}
                      fontWeight={600}
                      fill="var(--foreground)"
                      className="usage-timeline-provider"
                    >
                      {lane.name}
                    </text>
                    <text x={6} y={cy + 13} fontSize={11} fill="var(--muted-foreground)">
                      {text("Lowest remaining {percent}%", { percent: minRemaining })}
                    </text>
                  </g>
                  <rect
                    x={left}
                    y={cy - 3.5}
                    width={width}
                    height={7}
                    rx={3.5}
                    fill="var(--usage-track, color-mix(in srgb, var(--foreground) 10%, var(--card)))"
                  />
                  {activeTrackWidth > 2 ? (
                    <rect
                      x={nowX}
                      y={cy - 3.5}
                      width={activeTrackWidth}
                      height={7}
                      rx={3.5}
                      fill={barColor}
                      opacity={0.82}
                    />
                  ) : null}
                  {early && early.runOut !== null ? (
                    <>
                      <rect
                        data-timeline-gap
                        x={gapStartX}
                        y={cy - 4.5}
                        width={gapWidth}
                        height={9}
                        rx={4.5}
                        fill={`url(#${id})`}
                        stroke="var(--usage-gap-stroke, var(--destructive))"
                        strokeWidth={1}
                        opacity={showPreview ? 0.28 : 1}
                      />
                      {showPreview && resetPreview ? (
                        <>
                          <rect
                            data-timeline-gap-preview
                            className="usage-timeline-gap-preview"
                            x={gapStartX}
                            y={cy - 4.5}
                            width={Math.max(8, gapWidth)}
                            height={9}
                            rx={4.5}
                          />
                          <text
                            className="usage-timeline-gap-preview-label"
                            x={gapLabelX}
                            y={gapLabelY}
                            textAnchor={gapLabelAnchor}
                            fontSize={11}
                            fontWeight={600}
                            fill="var(--success-foreground, var(--foreground))"
                          >
                            {text("Preview: fill gap with {label}", { label: resetPreview.label })}
                          </text>
                        </>
                      ) : (
                        <text
                          data-timeline-gap-label
                          x={gapLabelX}
                          y={gapLabelY}
                          textAnchor={gapLabelAnchor}
                          fontSize={11}
                          fontWeight={500}
                          fill="var(--destructive-foreground, var(--destructive))"
                        >
                          {gapLabel(early.at - early.runOut)}
                        </text>
                      )}
                      {hasResetCredits && onOpenResetPool ? (
                        <g
                          data-timeline-rc-trigger={laneId}
                          className="usage-timeline-rc-dot"
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenResetPool(laneId);
                          }}
                        >
                          <title>
                            {text("Click to choose a reset credit for {provider}", {
                              provider: lane.name,
                            })}
                          </title>
                          <circle cx={gapStartX} cy={cy} r={7.5} />
                          <circle className="usage-timeline-rc-core" cx={gapStartX} cy={cy} r={3} />
                        </g>
                      ) : null}
                    </>
                  ) : null}
                  {placedEvents.map(({ event: e, placement }) => {
                    const labelY = cy + placement.dy;
                    const leaderEndY = labelY - 3;
                    const leaderStartY = placement.side === "above" ? cy - 7 : cy + 7;
                    const leaderElbowX = placement.eventX + (placement.right ? -7 : 7);
                    const dotColor =
                      early && early.at === e.at && early.kind === e.kind
                        ? "var(--destructive)"
                        : barColor;
                    return (
                      <g key={e.key}>
                        {placement.level >= 1 ? (
                          <path
                            d={`M ${placement.eventX} ${leaderStartY} V ${leaderEndY} H ${leaderElbowX}`}
                            fill="none"
                            stroke="var(--border)"
                            strokeWidth={1}
                            strokeDasharray="2 2"
                            opacity={0.75}
                          />
                        ) : null}
                        <circle
                          data-reset-point
                          data-reset-at={e.at}
                          cx={placement.eventX}
                          cy={cy}
                          r={4.8}
                          fill="var(--card)"
                          stroke={dotColor}
                          strokeWidth={2.2}
                        />
                        <text
                          data-timeline-label-tier={placement.tier}
                          x={placement.textX}
                          y={labelY}
                          textAnchor={placement.right ? "end" : "start"}
                          fontSize={11}
                          fontWeight={600}
                          fill="var(--foreground)"
                          className="usage-timeline-event"
                        >
                          <tspan>{stamp(e.at)}</tspan>
                          <tspan fill="var(--muted-foreground)" fontWeight={500}>
                            {" · "}
                            {e.label}
                          </tspan>
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          {detailPopover}
        </div>
      </section>
    </div>
  );
}
