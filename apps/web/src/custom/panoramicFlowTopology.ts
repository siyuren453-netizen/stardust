import type { PanoramicFlowEdge } from "./panoramicDashboard.logic";

interface FlowEdgeAnchor {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
}

export function buildFlowTopologyKey(
  visibleNodeIds: Iterable<string>,
  edges: readonly PanoramicFlowEdge[],
): string {
  const nodePart = Array.from(visibleNodeIds).join("\u001f");
  const edgePart = edges
    .map((edge) => `${edge.id}\u001e${edge.fromNodeId}\u001e${edge.toNodeId}`)
    .join("\u001f");
  return `${nodePart}\u001d${edgePart}`;
}

export function parseFlowEdgesFromTopologyKey(topologyKey: string): readonly FlowEdgeAnchor[] {
  const separatorIndex = topologyKey.indexOf("\u001d");
  if (separatorIndex === -1) return [];
  const edgePart = topologyKey.slice(separatorIndex + 1);
  if (edgePart.length === 0) return [];
  const result: FlowEdgeAnchor[] = [];
  for (const entry of edgePart.split("\u001f")) {
    const [id, fromNodeId, toNodeId] = entry.split("\u001e");
    if (id && fromNodeId && toNodeId) {
      result.push({ id, fromNodeId, toNodeId });
    }
  }
  return result;
}
