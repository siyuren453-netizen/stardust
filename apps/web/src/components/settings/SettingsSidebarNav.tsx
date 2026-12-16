import { useUiText } from "~/i18n/useUiText";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import {
  ArchiveIcon,
  BotIcon,
  BrainIcon,
  CalendarClockIcon,
  CpuIcon,
  createLucideIcon,
  FileDiffIcon,
  FlaskConicalIcon,
  FolderTreeIcon,
  HardDriveIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  KeyIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  KeyRoundIcon,
  MicIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { SidebarInput } from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import {
  searchSettings,
  revealSettingsSearchTarget,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import {
  useAvailableSettingsSearchItems,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { useEnvironments } from "../../state/environments";
import { useOptionalFeatureEnabled } from "../optionalFeatures";

const NAV_ITEM_CLASS =
  "group/section flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-stardust-body text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-(--shell-selected-row) aria-[current=page]:font-medium";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);
const T3ConnectSidebarSignIn = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarSignIn,
  })),
);
const T3ConnectSidebarAvatar = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarAvatar,
  })),
);
const SETTINGS_SECTION_ICONS: Readonly<
  Record<
    SettingsPath,
    ComponentType<{
      className?: string;
    }>
  >
> = {
  "/settings/general": Settings2Icon,
  "/settings/accounts": KeyIcon,
  "/settings/diagnostics": CpuIcon,
  "/settings/voice": MicIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/providers": BotIcon,
  "/settings/memory": BrainIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/storage": HardDriveIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": ArchiveIcon,
};

// Pages without a nav entry highlight the entry that links to them.
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/usage": "/settings/accounts",
  "/settings": "/settings/general",
  "/settings/open-source-licenses": "/settings/about",
};

// Attached only to the highlighted result, so it runs whenever the highlight lands on a row.
function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-4 shrink-0" />;
}

/** The settings navigation in the left column: always-on search and all grouped sections. */
export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const uiText = useUiText();
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const searchableItems = useAvailableSettingsSearchItems();
  const { environments } = useEnvironments();
  const pendingMemoryCount = environments.reduce(
    (count, environment) =>
      count + (environment.serverConfig?.settings.memory?.pending.length ?? 0),
    0,
  );
  const navGroups = settingsNavGroups(useHasSecretProvidersEnvironment());
  const scheduledTasksEnabled = useOptionalFeatureEnabled("scheduledTasks");
  const visibleNavGroups = navGroups
    .map((group) => ({
      ...group,
      paths: group.paths.filter(
        (path) => scheduledTasksEnabled || path !== "/settings/scheduled-tasks",
      ),
    }))
    .filter((group) => group.paths.length > 0);
  const isActive = (to: SettingsPath) => activePath === to || activePath.startsWith(`${to}/`);
  const results = searchSettings(query, searchableItems, m);
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"], [aria-modal="true"], [data-slot$="popup"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const clearSearch = () => {
    setQuery("");
    setActiveResultIndex(0);
  };
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    clearSearch();
    searchInputRef.current?.blur();
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query) {
        clearSearch();
      } else if (!event.repeat) {
        searchInputRef.current?.blur();
      }
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeResultIndex + 1) % results.length;
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeResultIndex - 1 + results.length) % results.length;
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };
  const renderEntry = (
    to: SettingsPath,
    label: string,
    Icon: ComponentType<{ className?: string }>,
  ) => (
    <li key={to}>
      <Link
        to={to}
        replace
        data-settings-section={to}
        aria-current={isActive(to) ? "page" : undefined}
        onPointerEnter={() => preloadSection(to)}
        onFocus={() => preloadSection(to)}
        className={NAV_ITEM_CLASS}
      >
        <Icon className="size-4 shrink-0 text-sidebar-muted-foreground group-aria-[current=page]/section:text-primary" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {to === "/settings/memory" && pendingMemoryCount > 0 ? (
          <span
            data-memory-pending-badge=""
            className="rounded-full bg-info/15 px-1.5 text-2xs tabular-nums text-info-foreground"
          >
            {pendingMemoryCount}
          </span>
        ) : null}
      </Link>
    </li>
  );
  const renderSettingsItem = (to: SettingsPath) =>
    renderEntry(
      to,
      to === "/settings/memory" ? uiText("Memory settings") : uiText(m(SETTINGS_NAV_LABELS[to])),
      SETTINGS_SECTION_ICONS[to],
    );
  return (
    <nav
      aria-label={gt("Settings sections")}
      className="flex min-h-0 flex-1 flex-col text-foreground"
    >
      <div className="flex shrink-0 flex-col gap-1 px-2 pb-3">
        <div className="flex items-center">
          <h2 className="shell-secondary-heading mx-0! flex-1">{uiText("Settings")}</h2>
        </div>
        <div className="flex h-8 shrink-0 items-center gap-2 rounded-lg bg-card px-2 ring-1 ring-inset ring-border focus-within:ring-2 focus-within:ring-ring">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          {/* Native search inputs clear on Escape even during IME composition. */}
          <SidebarInput
            ref={searchInputRef}
            nativeInput
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActiveResultIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={gt("Search settings")}
            aria-label={gt("Search settings")}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isSearching && hasResults}
            aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
            aria-activedescendant={
              isSearching && results[activeResultIndex]
                ? `settings-search-result-${results[activeResultIndex].id}`
                : undefined
            }
            className="h-6 min-w-0 flex-1"
          />
          {query ? (
            <Button
              type="button"
              size="icon-micro"
              variant="ghost-muted"
              className="shrink-0"
              aria-label={gt("Clear settings search")}
              onClick={() => {
                clearSearch();
                searchInputRef.current?.focus();
              }}
            >
              <XIcon className="size-3" />
            </Button>
          ) : (
            <Kbd>{"/"}</Kbd>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2 pb-2">
        {isSearching && results.length === 0 ? (
          <p role="status" className="px-2 py-6 text-center text-xs text-muted-foreground">
            <T>No settings found</T>
          </p>
        ) : null}
        {isSearching ? (
          <ul
            id={hasResults ? "settings-search-results" : undefined}
            role={hasResults ? "listbox" : undefined}
            aria-label={hasResults ? gt("Settings search results") : undefined}
            className="grid gap-0.5"
          >
            {results.map((item, index) => (
              <li
                key={item.id}
                id={`settings-search-result-${item.id}`}
                role="option"
                aria-selected={index === activeResultIndex}
                ref={index === activeResultIndex ? scrollResultIntoView : undefined}
                onMouseMove={() => setActiveResultIndex(index)}
                onPointerEnter={() => preloadSection(item.to)}
                onClick={() => handleSearchResultClick(item)}
                className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-muted-foreground aria-selected:bg-(--shell-selected-row) aria-selected:text-foreground"
              >
                <SettingsSectionIcon to={item.to} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 wrap-anywhere text-stardust-body font-medium text-foreground">
                    {uiText(m(item.title))}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {uiText(m(SETTINGS_SECTION_LABELS[item.to]))}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-4">
            {visibleNavGroups.map((group, index) => (
              <div key={group.heading} className="flex flex-col gap-0.5">
                <h3
                  id={`settings-nav-group-${index}`}
                  className="px-2 pb-0.5 text-xs font-medium text-sidebar-muted-foreground"
                >
                  {uiText(m(group.heading))}
                </h3>
                {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
                <ul
                  role="group"
                  aria-labelledby={`settings-nav-group-${index}`}
                  className="grid gap-0.5"
                >
                  {group.paths.map(renderSettingsItem)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 px-2 max-md:hidden">
        <Suspense fallback={null}>
          <T3ConnectSidebarSignIn />
        </Suspense>
        <Suspense fallback={null}>
          <T3ConnectSidebarAvatar />
        </Suspense>
      </div>
    </nav>
  );
}
