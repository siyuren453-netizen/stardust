import type { ComponentProps, ReactNode } from "react";
import { cn } from "~/lib/utils";

export function WorkspaceTag({ children }: { readonly children: ReactNode }) {
  return <span className="truncate text-xs font-normal text-muted-foreground">{children}</span>;
}

export function WorkspaceList({
  title,
  count,
  children,
}: {
  readonly title?: ReactNode;
  readonly count?: number;
  readonly children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      {title ? (
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          {title}
          {count === undefined ? null : <span className="font-medium tabular-nums">{count}</span>}
        </h2>
      ) : null}
      <div className="overflow-hidden rounded-xl border border-border/70 divide-y divide-border/70">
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
}: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      {icon}
      <div className="min-w-0 flex-1 basis-32">
        <div className="min-w-0 text-stardust-body font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div>
      </div>
      {actions ? (
        <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>
      ) : null}
    </div>
  );
}

/** A page's filter tab in the bar under PageTopBar, with an optional count after the label. */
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
        "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-stardust-body text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-ring aria-selected:bg-foreground/8 aria-selected:font-medium aria-selected:text-foreground",
        className,
      )}
    >
      {children}
      {count === undefined ? null : (
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span>
      )}
    </button>
  );
}

/** The 38px bar under PageTopBar that holds a page's filter tabs and a short note on the right. */
export function WorkspaceSubbar({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-9.5 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border px-4.5 py-1">
      {children}
    </div>
  );
}
