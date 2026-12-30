import type { GraphEdge, GraphNode, ProjectGraph, Investigation } from "../shared/index.js";
import type { Link } from "./layout.js";

export type Direction = "outgoing" | "incoming" | "both";

export function getRootMap(graph: ProjectGraph, root: GraphNode, direction: Direction) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const neighbors = new Map<string, Set<string>>();
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  function add(from: string, to: string): void {
    const group = neighbors.get(from) ?? new Set<string>();
    group.add(to);
    neighbors.set(from, group);
  }

  // На уровне классов объединяем вызовы методов по их владельцу.
  function owner(id: string): string {
    const node = nodes.get(id);
    if (root.kind === "class" && node?.parentId && nodes.get(node.parentId)?.kind === "class") return node.parentId;
    return id;
  }

  for (const edge of graph.edges) {
    if (!edge.targetId || edge.kind !== (root.kind === "module" ? "import" : "call")) continue;
    const sourceId = owner(edge.sourceId);
    const targetId = owner(edge.targetId);
    const key = JSON.stringify([sourceId, targetId]);
    if (sourceId === targetId || seen.has(key)) continue;
    seen.add(key);
    edges.push({ ...edge, sourceId, targetId });
    if (direction !== "incoming") add(sourceId, targetId);
    if (direction !== "outgoing") add(targetId, sourceId);
  }

  // Первое посещение даёт кратчайшее расстояние до центра даже при циклах.
  const queue = [root.id];
  const depth = new Map([[root.id, 0]]);

  for (const id of queue) {
    const level = depth.get(id)!;
    for (const next of neighbors.get(id) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, level + 1);
      queue.push(next);
    }
  }
  const links = edges.filter((edge) => {
    const source = depth.get(edge.sourceId);
    const target = depth.get(edge.targetId!);
    if (source === undefined || target === undefined) return false;
    if (direction === "both") return true;
    return direction === "incoming" ? target < source : source < target;
  });
  return { nodes: queue.map((id) => nodes.get(id)!), edges: links };
}

export function visibleLinks(edges: GraphEdge[], study?: Investigation): Link[] {
  const visible = study && new Set(study.steps.map(step => step.nodeId));
  const links = new Map<string, Link>();
  for (const { sourceId: from, targetId: to, kind, state } of edges) {
    if (!to || (visible && (!visible.has(from) || !visible.has(to)))) continue;
    links.set(JSON.stringify([from, to]), { from, to, kind, state });
  }
  if (!study?.links.length) return [...links.values()];
  const references = new Map(study.steps.map(step => [step.id, step.nodeId]));
  // Уточнения дополняют срез. Обратная стрелка не заменяет реальный вызов.
  const sourceCount = links.size;
  for (const step of study.links) {
    const from = references.get(step.from)!;
    const to = references.get(step.to)!;
    const key = JSON.stringify([from, to]);
    if (from !== to && !links.has(key) && !links.has(JSON.stringify([to, from]))) {
      // Доля пояснений после добавления должна остаться строго ниже 30%.
      if ((links.size + 1 - sourceCount) * 10 >= (links.size + 1) * 3) break;
      links.set(key, { from, to, kind: "annotation", state: "valid" });
    }
  }
  return [...links.values()];
}
