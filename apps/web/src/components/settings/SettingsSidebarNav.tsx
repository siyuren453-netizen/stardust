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
  ChevronDownIcon,
  ChevronRightIcon,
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
import { msg, T, useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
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
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useCustomText } from "../../custom/i18n/customText";
import { setCompactSettings, usePersonalPreferences } from "../../custom/personalPreferences";

type SettingsNavPath = SettingsPath | "/settings/accounts";

/** The five sections the left column always shows; the rest fold under More settings. */
const FEATURED_SETTINGS: ReadonlyArray<{
  readonly to: SettingsNavPath;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
}> = [
  { to: "/settings/accounts", label: msg("Accounts and limits"), icon: KeyIcon },
  { to: "/settings/appearance", label: msg("Appearance and colors"), icon: PaletteIcon },
  { to: "/settings/providers", label: msg("Agents and models"), icon: BotIcon },
  { to: "/settings/devices", label: msg("Phone pairing and remote access"), icon: SmartphoneIcon },
  { to: "/settings/diagnostics", label: msg("Performance and system"), icon: CpuIcon },
];
const FEATURED_PATHS = new Set<string>(FEATURED_SETTINGS.map(({ to }) => to));

const NAV_ITEM_CLASS =
  "flex h-7.5 w-full min-w-0 items-center gap-2.25 rounded-composer-control px-2 text-stardust-body text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-card aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-border";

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
  "/settings/diagnostics": WrenchIcon,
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
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsNavPath>> = {
  "/usage": "/settings/accounts",
  "/settings": "/settings/accounts",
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

/** The settings list in the left column: five fixed sections, search, and the rest folded. */
export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const uiText = useUiText();
  const customT = useCustomText();
  const gt = useGT();
  const m = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt("Settings sections"));
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  // The search toggle is unmounted while search is open, so Esc focuses it once it returns.
  const focusToggleOnMount = useRef(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const searchableItems = useAvailableSettingsSearchItems();
  const { environments } = useEnvironments();
  const pendingMemoryCount = environments.reduce(
    (count, environment) =>
      count + (environment.serverConfig?.settings.memory?.pending.length ?? 0),
    0,
  );
  const navGroups = settingsNavGroups(useHasSecretProvidersEnvironment())
    .map((group) => ({ ...group, paths: group.paths.filter((to) => !FEATURED_PATHS.has(to)) }))
    .filter((group) => group.paths.length > 0);
  const { compactSettings } = usePersonalPreferences();
  const [moreToggle, setMoreToggle] = useState<{
    readonly path: string;
    readonly open: boolean;
  } | null>(null);
  const foldedPaths = compactSettings ? navGroups.flatMap((group) => group.paths) : [];
  const isActive = (to: SettingsNavPath) => activePath === to || activePath.startsWith(`${to}/`);
  const moreExpanded =
    moreToggle !== null && moreToggle.path === activePath
      ? moreToggle.open
      : foldedPaths.some(isActive) || (moreToggle?.open ?? false);
  const results = searchSettings(query, searchableItems, m);
  const isSearching = query.trim().length > 0;
  const showSearch = searchOpen || isSearching;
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
      setSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node once it mounts
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  const clearSearch = () => {
    setQuery("");
    setActiveResultIndex(0);
  };
  const closeSearch = () => {
    clearSearch();
    setSearchOpen(false);
    focusToggleOnMount.current = true;
  };
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    clearSearch();
    setSearchOpen(false);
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
      if (query) clearSearch();
      else if (!event.repeat) closeSearch();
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
    to: SettingsNavPath,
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
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {to === "/settings/memory" && pendingMemoryCount > 0 ? (
          <span className="rounded-full bg-info/15 px-1.5 text-2xs tabular-nums text-info-foreground">
            {pendingMemoryCount}
          </span>
        ) : null}
      </Link>
    </li>
  );
  const renderSettingsItem = (to: SettingsPath) =>
    renderEntry(
      to,
      to === "/settings/memory" ? uiText("Memory settings") : m(SETTINGS_NAV_LABELS[to]),
      SETTINGS_SECTION_ICONS[to],
    );
  return (
    <nav
      {...navArea}
      aria-label={gt("Settings sections")}
      className="flex min-h-0 flex-1 flex-col text-foreground"
    >
      <div className="flex shrink-0 items-center pe-2">
        <h2 className="shell-secondary-heading flex-1">{uiText("Settings")}</h2>
        {showSearch ? null : (
          <Button
            ref={(node) => {
              if (!node || !focusToggleOnMount.current) return;
              focusToggleOnMount.current = false;
              node.focus();
            }}
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Search settings")}
            onClick={() => setSearchOpen(true)}
          >
            <SearchIcon className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2">
        {showSearch ? (
          <div className="flex h-7.5 shrink-0 items-center gap-2 rounded-composer-control bg-card px-2 ring-1 ring-inset ring-border">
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
              onBlur={() => {
                if (!isSearching) setSearchOpen(false);
              }}
              placeholder={gt("Search")}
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
            {isSearching ? (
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
        ) : null}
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
                className="flex min-h-10 cursor-pointer items-start gap-2.25 rounded-composer-control px-2 py-1.5 text-muted-foreground aria-selected:bg-accent aria-selected:text-foreground"
              >
                <SettingsSectionIcon to={item.to} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-stardust-body font-medium text-foreground">
                    {uiText(m(item.title))}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {m(SETTINGS_SECTION_LABELS[item.to])}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-3">
            <ul className="grid gap-0.5">
              {FEATURED_SETTINGS.map(({ to, label, icon }) =>
                renderEntry(to, uiText(m(label)), icon),
              )}
            </ul>
            {compactSettings ? (
              <div className="flex flex-col gap-0.5 border-t border-border pt-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={moreExpanded}
                    onClick={() => setMoreToggle({ path: activePath, open: !moreExpanded })}
                    className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-composer-control px-2 text-left text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {moreExpanded ? (
                      <ChevronDownIcon className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronRightIcon className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{customT("More settings")}</span>
                    <span className="ms-auto shrink-0 text-2xs tabular-nums">
                      {foldedPaths.length}
                    </span>
                  </button>
                  <Button
                    size="micro"
                    variant="ghost-muted"
                    className="shrink-0"
                    onClick={() => setCompactSettings(false)}
                  >
                    {customT("Show all")}
                  </Button>
                </div>
                {moreExpanded ? (
                  <ul className="grid gap-0.5">{foldedPaths.map(renderSettingsItem)}</ul>
                ) : null}
              </div>
            ) : (
              <>
                {navGroups.map((group, index) => (
                  <div key={group.heading} className="flex flex-col gap-0.5">
                    <h3
                      id={`settings-nav-group-${index}`}
                      className={cn(
                        "px-2 text-xs font-medium text-muted-foreground",
                        group.headingHidden && "sr-only",
                      )}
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
                <div className="flex justify-end border-t border-border pt-2">
                  <Button
                    size="micro"
                    variant="ghost-muted"
                    onClick={() => setCompactSettings(true)}
                  >
                    {customT("Keep compact")}
                  </Button>
                </div>
              </>
            )}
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
