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

export function groupFiles(files: GraphNode[]) {
  const groups = new Map<string, GraphNode[]>();
  for (const file of files) {
    const folder = file.filePath.slice(0, file.filePath.lastIndexOf("/") + 1) || "./";
    const items = groups.get(folder) ?? [];
    items.push(file);
    groups.set(folder, items);
  }
  return groups;
}

export function folderLinks(groups: Map<string, GraphNode[]>, edges: GraphEdge[]): Link[] {
  const owners = new Map<string, string>();
  for (const [folder, files] of groups) {
    for (const file of files) owners.set(file.id, folder);
  }
  const pairs = new Map<string, Link>();
  for (const edge of edges) {
    if (edge.kind !== "import" || !edge.targetId) continue;
    const from = owners.get(edge.sourceId);
    const to = owners.get(edge.targetId);
    if (!from || !to || from === to) continue;
    const key = JSON.stringify([from, to]);
    if (pairs.get(key)?.state !== "cyclic") pairs.set(key, { from, to, kind: edge.kind, state: edge.state });
  }
  return [...pairs.values()];
}

export function investigationLinks(study: Investigation, graph: ProjectGraph): Link[] {
  const references = new Map(study.steps.map((step) => [step.id, step.nodeId]));
  return study.links.map(({ from, to }) => {
    const edge = graph.edges.find((item) => item.sourceId === references.get(from) && item.targetId === references.get(to));
    return { from, to, kind: edge?.kind ?? "annotation", state: edge?.state ?? "valid" };
  });
}
