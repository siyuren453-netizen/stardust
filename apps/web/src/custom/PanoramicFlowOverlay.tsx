import { cn } from "../lib/utils";

export interface MeasuredEdge {
  readonly id: string;
  readonly d: string;
}

export interface MeasuredGraphState {
  readonly width: number;
  readonly height: number;
  readonly edges: readonly MeasuredEdge[];
}

export function FlowSvgOverlay({
  measured,
  hasHover,
  activeEdgeIds,
  runningEdgeIds,
}: {
  readonly measured: MeasuredGraphState;
  readonly hasHover: boolean;
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly runningEdgeIds: ReadonlySet<string>;
}) {
  if (measured.edges.length === 0 || measured.width <= 0 || measured.height <= 0) {
    return null;
  }
  const idleStaticEdges: MeasuredEdge[] = [];
  const idleRunningEdges: MeasuredEdge[] = [];
  const activeStaticEdges: MeasuredEdge[] = [];
  const activeRunningEdges: MeasuredEdge[] = [];
  for (const edge of measured.edges) {
    const isActive = hasHover && activeEdgeIds.has(edge.id);
    const isRunning = runningEdgeIds.has(edge.id);
    if (isActive && isRunning) {
      activeRunningEdges.push(edge);
    } else if (isActive) {
      activeStaticEdges.push(edge);
    } else if (isRunning) {
      idleRunningEdges.push(edge);
    } else {
      idleStaticEdges.push(edge);
    }
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <svg
        aria-hidden
        data-slot="panoramic-flow-edges"
        width={measured.width}
        height={measured.height}
        className="block"
      >
        {idleStaticEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="false"
            data-edge-running="false"
            d={edge.d}
            fill="none"
            strokeWidth={1}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "stroke-(--glimmer-line-strong) transition-[stroke,opacity] duration-150",
              hasHover && "opacity-30",
            )}
          />
        ))}
        {idleRunningEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="false"
            data-edge-running="true"
            d={edge.d}
            fill="none"
            strokeWidth={1.15}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "stroke-(--glimmer-lamp-text) transition-[stroke,opacity] duration-150",
              hasHover ? "opacity-30" : "opacity-75",
            )}
          />
        ))}
        {activeStaticEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="true"
            data-edge-running="false"
            d={edge.d}
            fill="none"
            strokeWidth={1.35}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-foreground/75 transition-[stroke,opacity] duration-150"
          />
        ))}
        {activeRunningEdges.map((edge) => (
          <path
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-active="true"
            data-edge-running="true"
            d={edge.d}
            fill="none"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-(--glimmer-lamp) transition-[stroke,opacity] duration-150"
          />
        ))}
      </svg>
    </div>
  );
}
