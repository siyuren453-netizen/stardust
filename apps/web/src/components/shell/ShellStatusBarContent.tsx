import { SidebarHostStatusRow } from "../sidebar/SidebarHostStatusRow";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";

export function ShellStatusBarContent() {
  return (
    <>
      <ShellQuotaSummary />
      <SidebarHostStatusRow />
    </>
  );
}
