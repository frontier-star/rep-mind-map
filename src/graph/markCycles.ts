import type { DependencyCycle, GraphEdge } from "../shared/index.js";

type AdjacentElements = Map<string, string[]>;

type Visit = {
  elementId: string;
  expanded: boolean;
};

function addNeighbor(adjacency: AdjacentElements, elementId: string, neighborId: string): void {
  const neighbors = adjacency.get(elementId);
  if (neighbors) {
    neighbors.push(neighborId);
  } else {
    adjacency.set(elementId, [neighborId]);
  }
}

function getFinishOrder(elementIds: Set<string>, outgoing: AdjacentElements): string[] {
  const visited = new Set<string>();
  const finishOrder: string[] = [];

  for (const elementId of elementIds) {
    const pending: Visit[] = [{ elementId, expanded: false }];
    while (pending.length > 0) {
      const visit = pending.pop();
      if (!visit) break;
      if (visit.expanded) {
        finishOrder.push(visit.elementId);
      } else if (!visited.has(visit.elementId)) {
        visited.add(visit.elementId);
        pending.push({ elementId: visit.elementId, expanded: true });
        for (const neighborId of outgoing.get(visit.elementId) ?? []) {
          pending.push({ elementId: neighborId, expanded: false });
        }
      }
    }
  }

  return finishOrder;
}

function getComponentRoots(finishOrder: string[], incoming: AdjacentElements): Map<string, string> {
  const componentRoots = new Map<string, string>();

  for (const rootId of finishOrder.reverse()) {
    const pending = [rootId];
    while (pending.length > 0) {
      const elementId = pending.pop();
      if (elementId === undefined || componentRoots.has(elementId)) continue;

      componentRoots.set(elementId, rootId);
      for (const neighborId of incoming.get(elementId) ?? []) {
        pending.push(neighborId);
      }
    }
  }

  return componentRoots;
}

export function markCycles(edges: GraphEdge[]): DependencyCycle[] {
  const elementIds = new Set<string>();
  const outgoing: AdjacentElements = new Map();
  const incoming: AdjacentElements = new Map();

  for (const edge of edges) {
    if (edge.state === "broken" || edge.targetId === null) continue;

    elementIds.add(edge.sourceId);
    elementIds.add(edge.targetId);
    addNeighbor(outgoing, edge.sourceId, edge.targetId);
    addNeighbor(incoming, edge.targetId, edge.sourceId);
  }

  // Обходы прямого и обратного графа находят группы взаимно достижимых узлов.
  const componentRoots = getComponentRoots(getFinishOrder(elementIds, outgoing), incoming);
  const cycles = new Map<string, DependencyCycle>();

  for (const edge of edges) {
    if (edge.state === "broken" || edge.targetId === null) continue;
    const componentRoot = componentRoots.get(edge.sourceId);
    if (componentRoot === undefined || componentRoot !== componentRoots.get(edge.targetId)) continue;

    edge.state = "cyclic";
    const cycle = cycles.get(componentRoot);
    if (cycle) {
      cycle.edgeIds.push(edge.id);
    } else {
      cycles.set(componentRoot, { edgeIds: [edge.id] });
    }
  }

  return [...cycles.values()];
}
