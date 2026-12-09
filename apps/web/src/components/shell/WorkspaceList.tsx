import type { ComponentProps, ReactNode } from "react";
import { cn } from "~/lib/utils";

export function WorkspaceTag({
  children,
  online,
}: {
  readonly children: ReactNode;
  readonly online?: boolean;
}) {
  return (
    <span
      className={cn(
        "truncate rounded-md px-2 py-0.5 text-xs",
        online ? "bg-success/12 text-success-foreground" : "bg-foreground/5 text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

export function WorkspaceList({
  title,
  count,
  children,
}: {
  readonly title: ReactNode;
  readonly count?: number;
  readonly children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        {title}
        {count === undefined ? null : <span className="font-medium tabular-nums">{count}</span>}
      </h2>
      <div className="overflow-hidden rounded-rail-item border border-border divide-y divide-border">
        {children}
      </div>
    </section>
  );
}

export function WorkspaceRow({
  icon,
  title,
  detail,
  actions,
  tone,
}: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly actions?: ReactNode;
  readonly tone?: "warning" | "error" | undefined;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5",
        tone === "warning" && "bg-warning/7",
        tone === "error" && "bg-destructive/5",
      )}
    >
      {icon}
      <div className="min-w-0 flex-1 basis-32">
        <div className="min-w-0 text-stardust-body font-medium">{title}</div>
        <div className="mt-px text-xs text-muted-foreground">{detail}</div>
      </div>
      {actions ? (
        <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>
      ) : null}
    </div>
  );
}

/** A page's filter pill in the bar under PageTopBar, with an optional count after the label. */
export function WorkspaceTab({
  className,
  count,
  children,
  ...props
}: ComponentProps<"button"> & { readonly count?: number | undefined }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-6 items-center gap-1.25 whitespace-nowrap rounded-full px-2.25 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-selected:bg-foreground/8 aria-selected:font-medium aria-selected:text-foreground",
        className,
      )}
    >
      {children}
      {count === undefined ? null : (
        <span className="text-2xs font-normal tabular-nums text-muted-foreground">{count}</span>
      )}
    </button>
  );
}

/** The 38px bar under PageTopBar that holds a page's filter pills and a short note on the right. */
export function WorkspaceSubbar({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-9.5 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border px-4.5 py-1">
      {children}
    </div>
  );
}
