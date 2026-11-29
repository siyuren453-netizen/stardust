import {
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronsDownUpIcon,
  ListTreeIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { TimelineMinimapItem } from "../components/chat/timelineMinimapItems";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import {
  buildConversationOutlineItems,
  filterConversationOutlineItems,
  hasOpenBlockingOverlay,
  isOutlineRailVisibleAndActive,
  ownsOutlineShortcutScope,
  resolveAdjacentOutlineTurnIndex,
  resolveOutlineShortcutAction,
  type ConversationOutlineItem,
  type StepsToggleMode,
} from "./conversationOutline.logic";
import { useOutlineText } from "./i18n/outlineText";

function OutlinePopoverBody({
  items,
  currentIndex,
  query,
  onQueryChange,
  onSelectOutlineItem,
}: {
  readonly items: ReadonlyArray<TimelineMinimapItem>;
  readonly currentIndex: number | null;
  readonly query: string;
  readonly onQueryChange: (nextQuery: string) => void;
  readonly onSelectOutlineItem: (item: ConversationOutlineItem) => void;
}) {
  const t = useOutlineText();
  const outlineItems = buildConversationOutlineItems(items);
  const filteredItems = filterConversationOutlineItems(outlineItems, query);
  const hasQuery = query.trim().length > 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>{t("Conversation outline")}</PopoverTitle>
        <span className="text-2xs tabular-nums text-muted-foreground">
          {hasQuery
            ? t("Showing {matched} of {total}", {
                matched: filteredItems.length,
                total: outlineItems.length,
              })
            : t("{count} turns", { count: outlineItems.length })}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Input
            autoFocus
            size="compact"
            value={query}
            onChange={(event) => onQueryChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (event.key === "Enter" && filteredItems.length > 0) {
                event.preventDefault();
                const first = filteredItems[0];
                if (first) onSelectOutlineItem(first);
              }
            }}
            placeholder={t("Search prompts...")}
            aria-label={t("Search conversation prompts")}
          />
        </div>
        {query.length > 0 ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={t("Clear search")}
            onClick={() => onQueryChange("")}
          >
            <XIcon />
          </Button>
        ) : (
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none mr-1 size-3.5 shrink-0 text-muted-foreground"
          />
        )}
      </div>

      <Separator />

      {filteredItems.length > 0 ? (
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto pr-0.5">
          {filteredItems.map((item) => {
            const isCurrent = currentIndex === item.turnIndex;
            const displaySummary = item.summary.length > 0 ? item.summary : t("Attachment prompt");
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={isCurrent ? "location" : undefined}
                  aria-label={t("Jump to turn #{index}: {summary}", {
                    index: item.turnNumber,
                    summary: displaySummary,
                  })}
                  onClick={() => onSelectOutlineItem(item)}
                  className={cn(
                    "flex w-full cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                    isCurrent
                      ? "border-primary/40 bg-accent/65 text-foreground"
                      : "border-transparent hover:border-border/60 hover:bg-accent/45",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded px-1 py-0.5 font-mono text-3xs font-medium tabular-nums leading-none",
                      isCurrent ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    #{item.turnNumber}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 line-clamp-2 text-xs leading-snug",
                      item.summary.length > 0 ? "text-foreground" : "italic text-muted-foreground",
                    )}
                  >
                    {displaySummary}
                  </span>
                  {isCurrent ? (
                    <Badge size="sm" variant="secondary" className="mt-0.5 shrink-0">
                      {t("Current")}
                    </Badge>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 py-5 text-center">
          <p className="text-xs text-muted-foreground">{t("No matching turns")}</p>
          <Button size="xs" variant="ghost" onClick={() => onQueryChange("")}>
            {t("Clear search")}
          </Button>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-border/60 pt-1.5 text-2xs text-muted-foreground">
        <span>{t("Shortcut hint")}</span>
      </div>
    </div>
  );
}

const OUTLINE_RAIL_MIN_TURNS = 4;

export function ConversationOutlineRail({
  threadKey,
  items,
  currentIndex,
  atEnd,
  viewportElement,
  stepsToggleMode,
  onSelectTurn,
  onCollapseSteps,
  onRestoreSteps,
}: {
  readonly threadKey: string;
  readonly items: ReadonlyArray<TimelineMinimapItem>;
  readonly currentIndex: number | null;
  readonly atEnd: boolean;
  readonly viewportElement: HTMLDivElement | null;
  readonly stepsToggleMode: StepsToggleMode;
  readonly onSelectTurn: (item: TimelineMinimapItem) => void;
  readonly onCollapseSteps: () => void;
  readonly onRestoreSteps: () => void;
}) {
  const t = useOutlineText();
  const railRef = useRef<HTMLDivElement | null>(null);
  const [trackedThreadKey, setTrackedThreadKey] = useState(threadKey);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [query, setQuery] = useState("");

  if (trackedThreadKey !== threadKey) {
    setTrackedThreadKey(threadKey);
    setOutlineOpen(false);
    setQuery("");
  }

  const showOutline = items.length >= OUTLINE_RAIL_MIN_TURNS;
  const showStepsToggle = stepsToggleMode !== "hidden";

  const previousIndex = showOutline
    ? resolveAdjacentOutlineTurnIndex({
        itemCount: items.length,
        currentIndex,
        direction: "previous",
        atEnd,
      })
    : null;
  const nextIndex = showOutline
    ? resolveAdjacentOutlineTurnIndex({
        itemCount: items.length,
        currentIndex,
        direction: "next",
        atEnd,
      })
    : null;

  const handleShortcutKeyDown = useStableCallback((event: KeyboardEvent) => {
    const railElement = railRef.current;
    if (!isOutlineRailVisibleAndActive(railElement) || items.length < OUTLINE_RAIL_MIN_TURNS)
      return;
    const focusedElement =
      event.target instanceof Element
        ? event.target
        : document.activeElement instanceof Element
          ? document.activeElement
          : null;
    if (
      !ownsOutlineShortcutScope({
        railElement,
        viewportElement,
        focusedElement,
        allRails: document.querySelectorAll<HTMLElement>('[data-conversation-outline-rail="true"]'),
      })
    ) {
      return;
    }

    const action = resolveOutlineShortcutAction({
      event,
      itemCount: items.length,
      currentIndex,
      atEnd,
      activeElement: document.activeElement,
      hasBlockingOverlay: outlineOpen || hasOpenBlockingOverlay(document),
    });
    if (action === null) return;
    const targetItem = items[action.targetIndex];
    if (!targetItem) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectTurn(targetItem);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers a window keydown listener for Alt+Up/Alt+Down turn navigation while the outline rail is active.
  useEffect(() => {
    if (!showOutline) return;
    window.addEventListener("keydown", handleShortcutKeyDown);
    return () => window.removeEventListener("keydown", handleShortcutKeyDown);
  }, [handleShortcutKeyDown, showOutline]);

  if (!showOutline && !showStepsToggle) {
    return null;
  }

  const handleOutlineOpenChange = (nextOpen: boolean) => {
    setOutlineOpen(nextOpen);
    if (!nextOpen) {
      setQuery("");
    }
  };

  const handleSelectOutlineItem = (outlineItem: ConversationOutlineItem) => {
    const target = items[outlineItem.turnIndex];
    if (target) {
      onSelectTurn(target);
    }
    setOutlineOpen(false);
    setQuery("");
  };

  const handlePreviousTurn = () => {
    const target = previousIndex === null ? null : (items[previousIndex] ?? null);
    if (target) onSelectTurn(target);
  };

  const handleNextTurn = () => {
    const target = nextIndex === null ? null : (items[nextIndex] ?? null);
    if (target) onSelectTurn(target);
  };

  const previousLabel = t("Previous turn (Alt+Up)");
  const nextLabel = t("Next turn (Alt+Down)");
  const outlineTriggerLabel = `${t("Conversation outline")} (${t("{count} turns", { count: items.length })})`;

  return (
    <div
      ref={railRef}
      data-conversation-outline-rail="true"
      className="pointer-events-none absolute right-3 top-1/2 z-30 hidden -translate-y-1/2 md:block"
    >
      <div
        role="toolbar"
        aria-orientation="vertical"
        aria-label={t("Conversation outline")}
        className={cn(
          "pointer-events-auto flex flex-col items-center gap-0.5 rounded-lg border p-0.5 text-foreground transition-[opacity,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none",
          outlineOpen
            ? "border-border/65 bg-popover/95 opacity-100 shadow-sm"
            : "border-transparent bg-transparent opacity-30 hover:border-border/55 hover:bg-popover/90 hover:opacity-100 hover:shadow-xs focus-within:border-border/55 focus-within:bg-popover/90 focus-within:opacity-100 focus-within:shadow-xs",
        )}
      >
        {showOutline ? (
          <>
            <Popover open={outlineOpen} onOpenChange={handleOutlineOpenChange}>
              <SharedTooltipTrigger
                label={outlineTriggerLabel}
                side="left"
                render={<span className="inline-flex" />}
              >
                <PopoverTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant={outlineOpen ? "secondary" : "ghost"}
                      aria-label={outlineTriggerLabel}
                    >
                      <ListTreeIcon aria-hidden="true" />
                    </Button>
                  }
                />
              </SharedTooltipTrigger>
              <PopoverPopup side="left" align="center" width="md" padding="compact">
                {outlineOpen ? (
                  <OutlinePopoverBody
                    items={items}
                    currentIndex={currentIndex}
                    query={query}
                    onQueryChange={setQuery}
                    onSelectOutlineItem={handleSelectOutlineItem}
                  />
                ) : null}
              </PopoverPopup>
            </Popover>

            <span
              aria-hidden="true"
              className="pointer-events-none select-none pb-0.5 text-3xs leading-none tabular-nums text-muted-foreground"
            >
              {items.length}
            </span>

            <span aria-hidden="true" className="my-0.5 h-px w-4 bg-border/70" />

            <SharedTooltipTrigger
              label={previousLabel}
              side="left"
              render={<span className="inline-flex" />}
            >
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={previousIndex === null}
                aria-label={previousLabel}
                onClick={handlePreviousTurn}
              >
                <ChevronUpIcon aria-hidden="true" />
              </Button>
            </SharedTooltipTrigger>

            <SharedTooltipTrigger
              label={nextLabel}
              side="left"
              render={<span className="inline-flex" />}
            >
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={nextIndex === null}
                aria-label={nextLabel}
                onClick={handleNextTurn}
              >
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            </SharedTooltipTrigger>
          </>
        ) : null}

        {showStepsToggle ? (
          <>
            {showOutline ? (
              <span aria-hidden="true" className="my-0.5 h-px w-4 bg-border/70" />
            ) : null}
            {stepsToggleMode === "collapse" ? (
              <SharedTooltipTrigger
                label={t("Collapse expanded historical steps")}
                side="left"
                render={<span className="inline-flex" />}
              >
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Collapse expanded historical steps")}
                  onClick={onCollapseSteps}
                >
                  <ChevronsDownUpIcon aria-hidden="true" />
                </Button>
              </SharedTooltipTrigger>
            ) : (
              <SharedTooltipTrigger
                label={t("Restore previously collapsed steps")}
                side="left"
                render={<span className="inline-flex" />}
              >
                <Button
                  size="icon-xs"
                  variant="secondary"
                  aria-label={t("Restore previously collapsed steps")}
                  onClick={onRestoreSteps}
                >
                  <RotateCcwIcon aria-hidden="true" />
                </Button>
              </SharedTooltipTrigger>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
