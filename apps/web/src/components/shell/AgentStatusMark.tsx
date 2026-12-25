import type { ProviderDriverKind } from "@t3tools/contracts";

import { cn } from "~/lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

export type AgentStatus = "running" | "waiting" | "error" | "unread" | "idle";

const RING_CLASS: Record<Exclude<AgentStatus, "idle">, string> = {
  running: "stroke-(--glimmer-ok,var(--success))",
  waiting: "stroke-warning",
  error: "stroke-destructive",
  unread: "stroke-primary [stroke-dasharray:3_3.4]",
};

/** An agent's logo inside a status ring, shared by every list that shows who is working. */
export function AgentStatusMark(props: {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly acpRegistryAgentId?: string | null | undefined;
  readonly acpRegistryIconUrl?: string | null | undefined;
  readonly status: AgentStatus;
  readonly size?: "default" | "large";
  readonly label?: string;
  readonly className?: string;
}) {
  const large = props.size === "large";
  return (
    <span
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      data-agent-status={props.status}
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full",
        large ? "size-7" : "size-5.5",
        props.className,
      )}
    >
      <ProviderInstanceIcon
        driverKind={props.driverKind}
        displayName={props.displayName}
        acpRegistryAgentId={props.acpRegistryAgentId ?? undefined}
        acpRegistryIconUrl={props.acpRegistryIconUrl ?? undefined}
        showBadge={false}
        size="compact"
        iconClassName={large ? "size-4" : "size-3.5"}
      />
      <AgentStatusRing status={props.status} />
    </span>
  );
}

export function AgentStatusRing({ status }: { status: AgentStatus }) {
  if (status === "idle") return null;
  const isRunning = status === "running";
  return (
    <svg
      aria-hidden
      viewBox="0 0 22 22"
      fill="none"
      strokeWidth={1.5}
      className={cn(
        "pointer-events-none absolute inset-0 size-full",
        isRunning && "rounded-full shadow-running",
      )}
    >
      {isRunning ? (
        <circle cx="11" cy="11" r="10.1" className="stroke-(--glimmer-ok,var(--success))/22" />
      ) : null}
      <circle
        cx="11"
        cy="11"
        r="10.1"
        pathLength={100}
        transform="rotate(-90 11 11)"
        className={RING_CLASS[status]}
      />
    </svg>
  );
}

export { SidebarStatusGlyph, type SidebarGlyphStatus } from "./SidebarStatusGlyph";
