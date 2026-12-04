import { Link } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import { useUiText } from "../../i18n/useUiText";
import { useEnvironments } from "../../state/environments";
import { SidebarHostStatusRow } from "../sidebar/SidebarHostStatusRow";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";

export function ShellStatusBar() {
  const text = useUiText();
  const { environments } = useEnvironments();
  const hasProposal = environments.some(
    (env) => (env.serverConfig?.settings.memory?.pending?.length ?? 0) > 0,
  );
  return (
    <footer className="shell-status-bar">
      <Link to="/settings" aria-label={text("Settings")} className="shell-settings">
        <SettingsIcon size={14} />
        {hasProposal && <span className="shell-unread-dot" data-memory-proposal-dot="" />}
      </Link>
      <ShellQuotaSummary />
      <SidebarHostStatusRow />
    </footer>
  );
}
