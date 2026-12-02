import { type ComponentPropsWithoutRef, use } from "react";

import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { KeepAliveHiddenContext } from "./chat/backgroundThread";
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
  const keepAliveHidden = use(KeepAliveHiddenContext);

  return (
    <header
      data-liquid-workspace-header=""
      className={cn(
        "@container/quota-header flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] max-h-[var(--workspace-topbar-height)] min-w-0 shrink-0 items-center gap-2 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) sm:gap-3 [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left,padding-right] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out",
        electron && !keepAliveHidden && "drag-region",
        reserveNativeControls && "wco:pr-(--workspace-native-controls-inset)",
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
