import { Link, useLocation } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  ActivityIcon,
  BotIcon,
  GaugeIcon,
  PaletteIcon,
  SettingsIcon,
  SmartphoneIcon,
} from "lucide-react";
import { useUiText } from "../../../i18n/useUiText";
import { SETTINGS_NAV_LABELS } from "../../settings/settingsSearch";

export function SettingsSecondaryNav() {
  const text = useUiText();
  const messages = useMessages();
  const pathname = useLocation({ select: (location) => location.pathname });
  const primary = [
    { to: "/settings/accounts", label: text("Accounts and limits"), icon: GaugeIcon },
    { to: "/settings/appearance", label: text("Appearance and colors"), icon: PaletteIcon },
    { to: "/settings/providers", label: text("Agents and models"), icon: BotIcon },
    {
      to: "/settings/devices",
      label: text("Phone pairing and remote access"),
      icon: SmartphoneIcon,
    },
    { to: "/settings/diagnostics", label: text("Performance and system"), icon: ActivityIcon },
  ];
  const paths = new Set(primary.map(({ to }) => to));
  const entries = [
    ...primary,
    ...Object.entries(SETTINGS_NAV_LABELS)
      .filter(([to]) => !paths.has(to))
      .map(([to, label]) => ({ to, label: messages(label), icon: SettingsIcon })),
  ];
  return (
    <nav aria-label={text("Settings")} className="grid max-h-[65vh] gap-0.5 overflow-auto p-px">
      {entries.map((entry) => (
        <Link
          key={entry.to}
          to={entry.to}
          aria-current={pathname === entry.to ? "page" : undefined}
          activeOptions={{ exact: true }}
          className="flex h-7.5 items-center gap-2.25 rounded-composer-control px-2 text-stardust-body text-muted-foreground hover:bg-accent aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-border"
        >
          <entry.icon aria-hidden className="size-4" />
          <span className="truncate">{entry.label}</span>
        </Link>
      ))}
    </nav>
  );
}
