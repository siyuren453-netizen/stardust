import {
  ChevronDownIcon,
  Columns2Icon,
  Columns3Icon,
  LayoutGridIcon,
  Maximize2Icon,
  Minimize2Icon,
  Rows2Icon,
  SplitSquareHorizontalIcon,
  SplitSquareVerticalIcon,
  SquareIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Switch } from "../components/ui/switch";
import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { Toggle } from "../components/ui/toggle";
import { useIsMobile } from "../hooks/useMediaQuery";
import { cn } from "../lib/utils";
import { useSplitWorkbenchText, type SplitWorkbenchCopyKey } from "./i18n/splitWorkbenchText";
import {
  closeSplitWorkbench,
  getSplitPaneCount,
  MAX_SPLIT_PANES,
  PRIMARY_PANE_ID,
  reopenSplitWorkbench,
  restoreSplitLayout,
  setEdgeGlowEnabled,
  setShowCrossModelFooter,
  setSplitLayout,
  splitPane,
  toggleMaximizePane,
  useSplitWorkbench,
  type SplitPresetLayout,
  type SplitWorkbenchLayout,
} from "./splitWorkbench";
import { platformShortcutText } from "../lib/platformShortcutText";

const LAYOUT_OPTIONS: ReadonlyArray<{
  readonly layout: SplitPresetLayout;
  readonly labelKey: SplitWorkbenchCopyKey;
}> = [
  { layout: "single", labelKey: "Layout single" },
  { layout: "two-col", labelKey: "Layout two-col" },
  { layout: "two-row", labelKey: "Layout two-row" },
  { layout: "three-col", labelKey: "Layout three-col" },
  { layout: "three-pane", labelKey: "Layout three-pane" },
  { layout: "grid-2x2", labelKey: "Layout grid-2x2" },
];

const SHORTCUT_HINTS: ReadonlyArray<{
  readonly keys: string;
  readonly labelKey: SplitWorkbenchCopyKey;
}> = [
  { keys: "Alt+Shift+\\", labelKey: "Shortcut split right" },
  { keys: "Alt+Shift+-", labelKey: "Shortcut split down" },
  { keys: "Alt+Shift+←↑↓→", labelKey: "Shortcut focus pane" },
  { keys: "Alt+Shift+M", labelKey: "Shortcut maximize pane" },
  { keys: "Alt+Shift+W", labelKey: "Shortcut close pane" },
];

function LayoutPreviewGlyph({
  layout,
  selected,
}: {
  readonly layout: SplitPresetLayout;
  readonly selected: boolean;
}) {
  const cellClass = cn(
    "rounded-xs border",
    selected ? "border-primary/50 bg-primary/25" : "border-border/80 bg-muted/60",
  );
  const primaryCellClass = cn(
    "rounded-xs border",
    selected ? "border-primary/70 bg-primary/40" : "border-border bg-muted",
  );

  if (layout === "single") {
    return (
      <span aria-hidden className="grid h-6 w-8 grid-cols-1 grid-rows-1 p-0.5">
        <span className={primaryCellClass} />
      </span>
    );
  }
  if (layout === "two-col") {
    return (
      <span aria-hidden className="grid h-6 w-8 grid-cols-2 grid-rows-1 gap-0.5 p-0.5">
        <span className={primaryCellClass} />
        <span className={cellClass} />
      </span>
    );
  }
  if (layout === "two-row") {
    return (
      <span aria-hidden className="grid h-6 w-8 grid-cols-1 grid-rows-2 gap-0.5 p-0.5">
        <span className={primaryCellClass} />
        <span className={cellClass} />
      </span>
    );
  }
  if (layout === "three-col") {
    return (
      <span aria-hidden className="grid h-6 w-8 grid-cols-3 grid-rows-1 gap-0.5 p-0.5">
        <span className={primaryCellClass} />
        <span className={cellClass} />
        <span className={cellClass} />
      </span>
    );
  }
  if (layout === "three-pane") {
    return (
      <span aria-hidden className="grid h-6 w-8 grid-cols-2 grid-rows-2 gap-0.5 p-0.5">
        <span className={cn(primaryCellClass, "row-span-2")} />
        <span className={cellClass} />
        <span className={cellClass} />
      </span>
    );
  }
  return (
    <span aria-hidden className="grid h-6 w-8 grid-cols-2 grid-rows-2 gap-0.5 p-0.5">
      <span className={primaryCellClass} />
      <span className={cellClass} />
      <span className={cellClass} />
      <span className={cellClass} />
    </span>
  );
}

function ActiveLayoutIcon({
  layout,
  compact = false,
}: {
  readonly layout: SplitWorkbenchLayout;
  readonly compact?: boolean;
}) {
  const iconClassName = compact ? "size-3.5" : "size-4";
  if (layout === "two-col") return <Columns2Icon className={iconClassName} />;
  if (layout === "two-row") return <Rows2Icon className={iconClassName} />;
  if (layout === "three-col") return <Columns3Icon className={iconClassName} />;
  return <LayoutGridIcon className={iconClassName} />;
}

const COMPACT_SPLIT_TOGGLE_CLASS =
  "relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors [-webkit-app-region:no-drag] hover:bg-accent/70 hover:text-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary";

export function SplitWorkbenchToolbarButton({ compact = false }: { compact?: boolean }) {
  const { t } = useSplitWorkbenchText();
  const state = useSplitWorkbench();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  const isSplit = state.layout !== "single";
  const paneCount = getSplitPaneCount(state);
  const canSplitMore = !isMobile && paneCount < MAX_SPLIT_PANES;
  const activeTargetId = state.activePaneId ?? PRIMARY_PANE_ID;
  const splitButtonLabel = isSplit
    ? `${t("Split workbench")} · ${t("Split pane count ({count})", { count: paneCount })}`
    : `${t("Split right")} (${platformShortcutText("Alt+Shift+\\")})`;

  if (isMobile && !isSplit) {
    return null;
  }

  const menuTrigger = (
    <Button
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      aria-label={t("Split workbench")}
      aria-expanded={open}
      data-split-workbench-menu=""
      variant="ghost-muted"
      size={compact ? "icon-tiny" : "icon-xs"}
    >
      <ChevronDownIcon aria-hidden className="size-3" />
    </Button>
  );

  return (
    <div className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={splitButtonLabel}
        side="bottom"
      >
        {compact ? (
          <TogglePrimitive
            className={COMPACT_SPLIT_TOGGLE_CLASS}
            pressed={isSplit}
            aria-label={splitButtonLabel}
            data-split-workbench-toggle=""
            onClick={() => {
              if (!isSplit && !isMobile) {
                splitPane(PRIMARY_PANE_ID, "horizontal");
                return;
              }
              setOpen((current) => !current);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setOpen(true);
            }}
          >
            <ActiveLayoutIcon layout={state.layout} compact />
          </TogglePrimitive>
        ) : (
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={isSplit}
            aria-label={splitButtonLabel}
            data-split-workbench-toggle=""
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!isSplit && !isMobile) {
                splitPane(PRIMARY_PANE_ID, "horizontal");
                return;
              }
              setOpen((current) => !current);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setOpen(true);
            }}
          >
            <ActiveLayoutIcon layout={state.layout} />
          </Toggle>
        )}
      </SharedTooltipTrigger>

      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={t("Split workbench")}
          side="bottom"
        >
          <PopoverTrigger render={menuTrigger} />
        </SharedTooltipTrigger>

        <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
          <div className="space-y-2.5 text-foreground" data-slot="split-workbench-popover">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <PopoverTitle>{t("Split workbench")}</PopoverTitle>
                <Badge size="sm" variant={isSplit ? "info" : "secondary"}>
                  {isSplit
                    ? t("Split pane count ({count})", { count: paneCount })
                    : t("Layout single")}
                </Badge>
              </div>
              {isSplit ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    closeSplitWorkbench();
                    setOpen(false);
                  }}
                >
                  <SquareIcon aria-hidden />
                  <span>{t("Close split view")}</span>
                </Button>
              ) : state.lastSplitLayout !== null && !isMobile ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    reopenSplitWorkbench();
                    setOpen(false);
                  }}
                >
                  {t("Reopen split view")}
                </Button>
              ) : null}
            </div>

            {isMobile && isSplit ? (
              <p className="rounded-md border border-warning/40 bg-warning-surface px-2 py-1.5 text-2xs text-warning-foreground">
                {t("Split view paused on narrow screen")}
              </p>
            ) : null}

            <div className="grid grid-cols-2 gap-1.5">
              {LAYOUT_OPTIONS.map((option) => {
                const selected = state.layout === option.layout;
                return (
                  <button
                    key={option.layout}
                    type="button"
                    data-split-layout-option={option.layout}
                    aria-pressed={selected}
                    onClick={() => {
                      setSplitLayout(option.layout);
                    }}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      selected
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border/60 bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <LayoutPreviewGlyph layout={option.layout} selected={selected} />
                    <span className="min-w-0 truncate">{t(option.labelKey)}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={!canSplitMore}
                onClick={() => splitPane(activeTargetId, "horizontal")}
              >
                <SplitSquareHorizontalIcon aria-hidden />
                <span>{t("Split right")}</span>
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={!canSplitMore}
                onClick={() => splitPane(activeTargetId, "vertical")}
              >
                <SplitSquareVerticalIcon aria-hidden />
                <span>{t("Split down")}</span>
              </Button>
            </div>

            {isSplit ? (
              <div className="flex items-center gap-1.5">
                {state.maximizedPane !== null ? (
                  <div className="flex-1">
                    <Button size="xs" variant="outline" onClick={() => restoreSplitLayout()}>
                      <Minimize2Icon aria-hidden />
                      <span>{t("Restore split layout")}</span>
                    </Button>
                  </div>
                ) : (
                  <div className="flex-1">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toggleMaximizePane(activeTargetId)}
                    >
                      <Maximize2Icon aria-hidden />
                      <span>{t("Maximize pane")}</span>
                    </Button>
                  </div>
                )}
              </div>
            ) : null}

            <Separator />

            <div className="space-y-1">
              <div className="text-3xs font-medium text-muted-foreground">{t("Shortcuts")}</div>
              <div className="grid grid-cols-1 gap-1">
                {SHORTCUT_HINTS.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-2 text-3xs text-muted-foreground"
                  >
                    <span>{t(item.labelKey)}</span>
                    <kbd className="rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-3xs text-foreground">
                      {platformShortcutText(item.keys)}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="split-workbench-edge-glow"
                  className="min-w-0 flex-1 cursor-pointer select-none"
                >
                  <span className="block text-xs font-medium text-foreground">
                    {t("Semantic edge glow")}
                  </span>
                  <span className="block text-3xs leading-snug text-muted-foreground">
                    {t("Semantic edge glow hint")}
                  </span>
                </label>
                <Switch
                  id="split-workbench-edge-glow"
                  size="sm"
                  checked={state.edgeGlowEnabled}
                  onCheckedChange={setEdgeGlowEnabled}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="split-workbench-cross-model-footer"
                  className="min-w-0 flex-1 cursor-pointer select-none"
                >
                  <span className="block text-xs font-medium text-foreground">
                    {t("Turn model footer")}
                  </span>
                  <span className="block text-3xs leading-snug text-muted-foreground">
                    {t("Turn model footer hint")}
                  </span>
                </label>
                <Switch
                  id="split-workbench-cross-model-footer"
                  size="sm"
                  checked={state.showCrossModelFooter}
                  onCheckedChange={setShowCrossModelFooter}
                />
              </div>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
