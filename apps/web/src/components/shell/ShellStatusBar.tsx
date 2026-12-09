import { SidebarHostStatusRow } from "../sidebar/SidebarHostStatusRow";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";

export function ShellStatusBar() {
  return (
    <footer className="shell-status-bar">
      <ShellQuotaSummary />
      <SidebarHostStatusRow />
    </footer>
  );
}
