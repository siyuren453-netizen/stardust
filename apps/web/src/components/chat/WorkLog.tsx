import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import {
  createContext,
  use,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { cn } from "../../lib/utils";

const GroupedRows = createContext(false);

/** Groups may span virtualized timeline items. Each part owns its trailing space. */
export function WorkLogBlock({
  layout = "standalone",
  continues = false,
  children,
}: {
  layout?: "standalone" | "group-header" | "group-content";
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={
        continues || layout === "group-header"
          ? "pb-0"
          : layout === "group-content"
            ? "pb-1"
            : "pb-2"
      }
    >
      {children}
    </div>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return (
    <GroupedRows value>
      <div
        data-work-log-list=""
        className="flex w-full min-w-0 flex-col overflow-clip rounded-lg border border-border [&>div+div]:border-t [&>div+div]:border-border"
      >
        {children}
      </div>
    </GroupedRows>
  );
}

type RowContent = {
  icon?: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
};

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

function WorkLogLine({ icon, label, trailing, wrapLabel }: RowContent) {
  const localized = label;
  return (
    <div
      className={cn(
        "flex min-h-[30px] min-w-0 gap-2 text-stardust-body leading-relaxed select-none [&_*]:select-none",
        wrapLabel ? "items-start py-1" : "items-center",
      )}
    >
      <div
        className={cn("flex min-w-0 flex-1 gap-1.5", wrapLabel ? "items-start" : "items-center")}
      >
        {icon ? (
          <span
            className={cn(
              "relative flex w-6 shrink-0 items-center justify-center overflow-visible",
              wrapLabel ? "h-[1lh]" : "h-6",
            )}
          >
            <span className="flex size-6 items-center justify-center overflow-visible">
              <span className="flex size-full items-center justify-center">{icon}</span>
            </span>
          </span>
        ) : null}
        <div
          className={cn(
            "min-w-0 flex-1 text-secondary-label",
            !wrapLabel && "truncate [&_*]:whitespace-nowrap",
          )}
        >
          {typeof label === "string" &&
          /MCP server requires OAuth/.test(label) &&
          localized !== label ? (
            <Tooltip>
              <TooltipTrigger render={<span />}>{localized}</TooltipTrigger>
              <TooltipPopup>{label}</TooltipPopup>
            </Tooltip>
          ) : (
            localized
          )}
        </div>
      </div>
      {trailing}
    </div>
  );
}

function useRowClassName(interactive: boolean, focusable = interactive) {
  const grouped = use(GroupedRows);
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-md px-3 text-left transition-colors",
    grouped ? "py-0" : "border border-border",
    interactive && "cursor-pointer hover:bg-(--chat-fill)",
    focusable && focusRingClassName,
  );
}

export function WorkLogButton({
  icon,
  label,
  trailing,
  wrapLabel = false,
  ...buttonProps
}: RowContent & Omit<ComponentProps<"button">, "className" | "style" | "children">) {
  const className = useRowClassName(true);
  return (
    <button {...buttonProps} type="button" data-work-log-row="" className={className}>
      <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
    </button>
  );
}

type RowProps = Omit<ComponentProps<"div">, "className" | "style"> & {
  toggle?:
    | (Pick<ComponentProps<"button">, "aria-label" | "aria-expanded"> & { onToggle: () => void })
    | undefined;
};

export function WorkLogRow({
  icon,
  label,
  trailing,
  wrapLabel = false,
  toggle,
  children,
  ...rowProps
}: RowContent & RowProps) {
  const handleRowClick = toggle?.onToggle ?? rowProps.onClick;
  const className = useRowClassName(handleRowClick !== undefined, false);
  const detailsId = useId();
  return (
    <div {...rowProps} data-work-log-row="" className={className} onClick={handleRowClick}>
      {toggle ? (
        <>
          {/* Keep the full-row disclosure beside the links and other independent actions. */}
          <div className="relative [&>div_:is(a,button,[role=button],[role=link])]:relative [&>div_:is(a,button,[role=button],[role=link])]:z-20">
            <button
              aria-label={toggle["aria-label"]}
              aria-expanded={toggle["aria-expanded"]}
              type="button"
              aria-controls={detailsId}
              className={cn("absolute inset-0 z-10 cursor-pointer", focusRingClassName)}
            />
            <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
          </div>
          <div id={detailsId}>{children}</div>
        </>
      ) : (
        <>
          <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
          {children}
        </>
      )}
    </div>
  );
}

const LIVE_EDGE_PX = 4;

export function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
}: {
  children: ReactNode;
  kind?: "text" | "panel" | "media";

  followLive?: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const atLiveEdgeRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the scroller's scrollTop to the bottom after each commit while following live output
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (followLive && atLiveEdgeRef.current && scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  });
  return (
    <div
      ref={scrollerRef}
      data-work-log-details=""
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX;
      }}
      className={cn(
        "cursor-auto",
        kind === "text"
          ? "ms-7 flex max-h-96 flex-col gap-3 overflow-auto px-0.5 py-1 select-text"
          : kind === "panel"
            ? "mt-0.5 mb-1.5 pb-2"
            : "mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}
