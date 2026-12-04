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

export function WorkspaceTab({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "h-7 whitespace-nowrap rounded-composer-control px-2.5 text-stardust-body text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-selected:bg-card aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-border",
        className,
      )}
    />
  );
}
