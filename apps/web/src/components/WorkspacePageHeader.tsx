import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { useUtilityTopbarActive } from "./sidebar/utilityTopbarContext";
import { QuotaTopbar } from "./usage/QuotaTopbar";

export function WorkspacePageHeader({
  electron = false,
  reserveNativeControls = true,
  showQuota = false,
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"header"> & {
  readonly electron?: boolean;
  readonly reserveNativeControls?: boolean;
  readonly showQuota?: boolean;
}) {
  const utilityTopbarActive = useUtilityTopbarActive();
  return (
    <header
      data-liquid-workspace-header=""
      data-utility-page-header={utilityTopbarActive ? "true" : undefined}
      className={cn(
        "@container/quota-header flex min-w-0 shrink-0 items-center gap-2 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) sm:gap-3 [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left,padding-right] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out",
        utilityTopbarActive
          ? "h-9 min-h-9 max-h-9"
          : "h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] max-h-[var(--workspace-topbar-height)]",
        !utilityTopbarActive && electron && "drag-region",
        !utilityTopbarActive &&
          reserveNativeControls &&
          "wco:pr-(--workspace-native-controls-inset)",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        className,
      )}
      {...props}
    >
      {children}
      {showQuota ? <QuotaTopbar /> : null}
    </header>
  );
}
