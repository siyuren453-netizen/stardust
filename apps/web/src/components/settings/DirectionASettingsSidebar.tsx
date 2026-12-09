import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  BookmarkIcon,
  BotIcon,
  FlaskConicalIcon,
  FolderIcon,
  GitBranchIcon,
  InfoIcon,
  KeyboardIcon,
  MonitorIcon,
  PaletteIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";

import { useUiText } from "../../i18n/useUiText";
import { useEnvironments } from "../../state/environments";
import type { SettingsPath } from "./settingsSearch";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";

interface DirectionASettingsItem {
  readonly to: SettingsPath;
  readonly icon: LucideIcon;
  readonly label?: string;
  readonly uiKey?: "General" | "Memory settings";
  readonly aliasPaths?: ReadonlyArray<string>;
}

interface DirectionASettingsGroup {
  readonly heading: string;
  readonly items: ReadonlyArray<DirectionASettingsItem>;
}

const DIRECTION_A_SETTINGS_GROUPS: ReadonlyArray<DirectionASettingsGroup> = [
  {
    heading: msg("Appearance & habits"),
    items: [
      {
        to: "/settings/general",
        icon: SlidersHorizontalIcon,
        uiKey: "General",
        aliasPaths: ["/settings", "/settings/chat", "/settings/voice"],
      },
      { to: "/settings/appearance", icon: PaletteIcon, label: msg("Appearance") },
      {
        to: "/settings/keybindings",
        icon: KeyboardIcon,
        label: msg("Keybindings"),
        aliasPaths: ["/settings/snap-shot"],
      },
    ],
  },
  {
    heading: msg("Agents & accounts"),
    items: [
      {
        to: "/settings/providers",
        icon: BotIcon,
        label: msg("Agents & models"),
        aliasPaths: ["/settings/threads", "/settings/browser"],
      },
      {
        to: "/settings/accounts",
        icon: UserRoundIcon,
        label: msg("Accounts & limits"),
        aliasPaths: ["/usage"],
      },
      { to: "/settings/memory", icon: BookmarkIcon, uiKey: "Memory settings" },
    ],
  },
  {
    heading: msg("Projects & code"),
    items: [
      {
        to: "/settings/projects",
        icon: FolderIcon,
        label: msg("Projects & workspaces"),
        aliasPaths: ["/settings/worktrees"],
      },
      {
        to: "/settings/source-control",
        icon: GitBranchIcon,
        label: msg("Source control & diffs"),
        aliasPaths: ["/settings/diffs"],
      },
    ],
  },
  {
    heading: msg("Devices & system"),
    items: [
      {
        to: "/settings/connections",
        icon: MonitorIcon,
        label: msg("Connections & devices"),
        aliasPaths: ["/settings/devices"],
      },
      {
        to: "/settings/access",
        icon: ShieldIcon,
        label: msg("Access & approvals"),
        aliasPaths: ["/settings/secrets"],
      },
      {
        to: "/settings/labs",
        icon: FlaskConicalIcon,
        label: msg("Labs"),
        aliasPaths: ["/settings/diagnostics", "/settings/maintenance", "/settings/storage"],
      },
      {
        to: "/settings/about",
        icon: InfoIcon,
        label: msg("About Glimmer"),
        aliasPaths: ["/settings/open-source-licenses"],
      },
    ],
  },
];

export function DirectionASettingsSidebar({ pathname }: { readonly pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const uiText = useUiText();
  const preloadSection = useSettingsSectionPrefetch();
  const { environments } = useEnvironments();
  const pendingMemoryCount = environments.reduce(
    (count, environment) =>
      count + (environment.serverConfig?.settings.memory?.pending.length ?? 0),
    0,
  );

  const isItemActive = (to: SettingsPath, aliasPaths?: ReadonlyArray<string>) => {
    if (pathname === to || pathname.startsWith(`${to}/`)) return true;
    return (
      aliasPaths?.some((alias) =>
        alias === "/settings"
          ? pathname === "/settings"
          : pathname === alias || pathname.startsWith(`${alias}/`),
      ) ?? false
    );
  };

  return (
    <nav aria-label={gt("Settings sections")} className="a-set-nav">
      {DIRECTION_A_SETTINGS_GROUPS.map((group) => (
        <div key={group.heading} className="a-set-group">
          <div className="a-group-head">
            <span>{m(group.heading)}</span>
          </div>
          {group.items.map((item) => {
            const active = isItemActive(item.to, item.aliasPaths);
            const Icon = item.icon;
            const label = item.uiKey ? uiText(item.uiKey) : item.label ? m(item.label) : "";
            return (
              <Link
                key={item.to}
                to={item.to}
                replace
                data-settings-section={item.to}
                aria-current={active ? "page" : undefined}
                onPointerEnter={() => preloadSection(item.to)}
                onFocus={() => preloadSection(item.to)}
                className="a-nav-btn a-settings-nav-item"
              >
                <span className="a-nav-left">
                  <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                </span>
                {item.to === "/settings/memory" && pendingMemoryCount > 0 ? (
                  <span className="a-nav-badge a-tnum">{pendingMemoryCount}</span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
