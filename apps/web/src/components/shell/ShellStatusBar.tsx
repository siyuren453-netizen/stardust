import { SidebarHostStatusRow } from "../sidebar/SidebarHostStatusRow";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";

export function attachShellStatusBar(node: HTMLElement | null) {
  if (!node) return;
  return () => {};
}

export function ShellStatusBar() {
  return (
    <footer ref={attachShellStatusBar} className="shell-status-bar">
      <ShellQuotaSummary />
      <SidebarHostStatusRow />
    </footer>
  );
}
