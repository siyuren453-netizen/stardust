import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { type ReactNode, use } from "react";

import { cn } from "~/lib/utils";
import { KeepAliveHiddenContext } from "../chat/backgroundThread";
import { SettingsTopBarContext } from "../settings/SettingsTopBarContext";

/**
 * The 46px bar every workspace page starts with: title and small tags on the left, the page's own
 * actions on the right, and room for the Windows caption buttons after them.
 */
export function PageTopBar(props: {
  readonly title: ReactNode;
  readonly titleClassName?: string;
  readonly titleLevel?: 1 | 2;
  readonly tags?: ReactNode;
  readonly tagsClassName?: string;
  readonly actions?: ReactNode;
  readonly actionsClassName?: string;
  readonly className?: string;
}) {
  const Heading = props.titleLevel === 2 ? "h2" : "h1";
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const settingsTopBar = use(SettingsTopBarContext);
  return (
    <header
      data-page-top-bar=""
      className={cn(
        "flex h-11.5 shrink-0 items-center gap-2.5 border-b border-border pr-3 pl-4.5",
        !keepAliveHidden && "drag-region",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        props.className,
      )}
    >
      {settingsTopBar?.title ? (
        <div className="min-w-0">{settingsTopBar.title}</div>
      ) : (
        <Heading
          className={cn(
            "min-w-[12.5rem] flex-1 basis-0 truncate text-sm font-semibold text-foreground max-[24rem]:min-w-0",
            props.titleClassName,
          )}
        >
          {props.title}
        </Heading>
      )}
      {props.tags ? (
        <div
          className={cn(
            "flex min-w-0 shrink items-center gap-2 overflow-hidden @max-[48rem]/quota-header:max-w-32 @max-[32rem]/quota-header:max-w-24",
            props.tagsClassName,
          )}
        >
          {props.tags}
        </div>
      ) : null}
      <div className="flex-1" />
      {props.actions || settingsTopBar?.trailingAction ? (
        <div
          data-page-top-bar-actions=""
          className={cn(
            "flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]",
            props.actionsClassName,
          )}
        >
          {props.actions}
          {settingsTopBar?.trailingAction}
        </div>
      ) : null}
      <div aria-hidden className="w-(--workspace-native-controls-inset) shrink-0" />
    </header>
  );
}
