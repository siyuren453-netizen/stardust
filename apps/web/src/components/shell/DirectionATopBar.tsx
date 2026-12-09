import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PanelLeftIcon, PanelRightIcon, SearchIcon } from "lucide-react";
import { memo } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useUiText } from "../../i18n/useUiText";
import { shortcutLabelForCommand } from "../../keybindings";
import { platformProfile } from "../../lib/PlatformProfile";
import { cn, isMacPlatform } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { StardustMark } from "../sidebar/StardustMark";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import {
  toggleDirectionAContextInspector,
  useDirectionAContextInspectorOpen,
} from "./directionAContextInspectorState";

export const DirectionATopBar = memo(function DirectionATopBar({
  showSidebar = true,
  macLeftInset = false,
}: {
  readonly showSidebar?: boolean;
  readonly macLeftInset?: boolean;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const { open, isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const goHome = useNavigateToMainApp();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pathname = useLocation({ select: (location) => location.pathname });
  const isUsage = pathname === "/usage";
  const inspectorOpen = useDirectionAContextInspectorOpen();
  const isMac = isMacPlatform(platformProfile.platform);
  const hasRightInspector =
    pathname === "/" ||
    pathname === "/new" ||
    pathname.startsWith("/draft/") ||
    pathname === "/bots" ||
    pathname.startsWith("/bots/") ||
    !(
      pathname === "/overview" ||
      pathname === "/board" ||
      pathname === "/rooms" ||
      pathname === "/usage" ||
      pathname === "/transfer" ||
      pathname === "/schedule" ||
      pathname === "/workflows" ||
      pathname === "/metrics" ||
      pathname === "/pull-requests" ||
      pathname === "/issues" ||
      pathname === "/settings" ||
      pathname.startsWith("/settings/")
    );
  const searchPlaceholder =
    pathname === "/settings" || pathname.startsWith("/settings/")
      ? gt("Search settings or conversations…")
      : pathname === "/rooms"
        ? gt("Search conversations or rooms…")
        : pathname === "/transfer"
          ? gt("Search conversations or files…")
          : pathname === "/schedule"
            ? gt("Search conversations or schedules…")
            : pathname === "/bots" || pathname.startsWith("/bots/")
              ? gt("Search conversations, assistants, or files…")
              : gt("Search conversations…");

  const toggleShortcut = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen: isUsage },
  });
  const toggleLabel = open
    ? toggleShortcut
      ? uiText("Collapse thread sidebar ({shortcut})", { shortcut: toggleShortcut })
      : uiText("Collapse thread sidebar")
    : toggleShortcut
      ? uiText("Expand thread sidebar ({shortcut})", { shortcut: toggleShortcut })
      : uiText("Expand thread sidebar");
  const inspectorLabel = inspectorOpen ? gt("Hide context panel") : gt("Show context panel");

  return (
    <header
      data-a-topbar=""
      aria-label={gt("Window title bar")}
      className={cn(
        "a-win-titlebar",
        isElectron && "drag-region",
        "wco:pr-(--workspace-native-controls-inset)",
      )}
    >
      <div
        className={cn(
          "a-win-titlebar-content",
          macLeftInset && "pl-(--desktop-window-controls-inset,90px)",
        )}
      >
        <div className="a-top-left">
          <Link
            aria-label={gt("Stardust home")}
            className="a-brand-mark [-webkit-app-region:no-drag]"
            onClick={(event) => {
              event.preventDefault();
              if (isMobile) setOpenMobile(false);
              void goHome();
            }}
            to="/"
          >
            <StardustMark tone="neutral" className="size-4 shrink-0 text-(--a-accent)" />
            <span data-stardust-label="" className="whitespace-nowrap">
              {uiText("Glimmer")}
            </span>
          </Link>
          {showSidebar ? (
            <SharedTooltipTrigger
              side="bottom"
              label={toggleLabel}
              render={
                <button
                  type="button"
                  aria-label={toggleLabel}
                  aria-pressed={open}
                  data-sidebar="trigger"
                  data-slot="sidebar-header-collapse"
                  className="a-icon-btn [-webkit-app-region:no-drag]"
                  onClick={toggleSidebar}
                />
              }
            >
              <PanelLeftIcon aria-hidden className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
        </div>

        <button
          type="button"
          data-testid="command-palette-trigger"
          data-a-topbar-search=""
          aria-label={gt("Search conversations ({shortcut})", {
            shortcut: isMac ? "⌘K" : "Ctrl+K",
          })}
          onClick={() => openCommandPalette()}
          className="a-cmd-trigger a-top-cmd [-webkit-app-region:no-drag]"
        >
          <span className="a-cmd-trigger-left min-w-0 truncate">
            <SearchIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{searchPlaceholder}</span>
          </span>
          <span className="a-kbd" aria-hidden="true">
            {isMac ? "⌘K" : "Ctrl+K"}
          </span>
        </button>

        <div className="a-top-right">
          {hasRightInspector ? (
            <SharedTooltipTrigger
              side="bottom"
              label={inspectorLabel}
              render={
                <button
                  type="button"
                  data-context-inspector-toggle=""
                  aria-label={inspectorLabel}
                  aria-pressed={inspectorOpen}
                  onClick={toggleDirectionAContextInspector}
                  className={cn(
                    "a-icon-btn [-webkit-app-region:no-drag]",
                    inspectorOpen && "a-insp-toggle",
                  )}
                />
              }
            >
              <PanelRightIcon aria-hidden className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </div>
    </header>
  );
});
