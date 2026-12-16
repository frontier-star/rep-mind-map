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

function folderOf(file: GraphNode): string {
  return file.filePath.slice(0, file.filePath.lastIndexOf("/") + 1) || "./";
}

export function groupFiles(files: GraphNode[]) {
  const groups = new Map<string, GraphNode[]>();
  for (const file of files) {
    const folder = folderOf(file);
    const items = groups.get(folder) ?? [];
    items.push(file);
    groups.set(folder, items);
  }
  return groups;
}

export function getFolderMap(files: GraphNode[], imports: GraphEdge[], nodes: Map<string, GraphNode>) {
  const local = new Set(files.map(file => file.id));
  const external = new Map<string, { folder: string; incoming: boolean; files: Set<GraphNode> }>();
  const links = new Map<string, Link>();

  // Одна папка может и импортировать местные файлы, и поставлять им зависимости.
  function group(file: GraphNode, incoming: boolean): string {
    const folder = folderOf(file);
    const id = (incoming ? "in:" : "out:") + (folder === "./" ? file.filePath : folder);
    if (!external.has(id)) external.set(id, { folder, incoming, files: new Set() });
    external.get(id)!.files.add(file);
    return id;
  }

  for (const { sourceId, targetId, state } of imports) {
    if (!targetId || (!local.has(sourceId) && !local.has(targetId))) continue;
    const source = nodes.get(sourceId);
    const target = nodes.get(targetId);
    if (!source || !target) continue;
    const from = local.has(sourceId) ? sourceId : group(source, true);
    const to = local.has(targetId) ? targetId : group(target, false);
    const key = JSON.stringify([from, to]);
    if (links.get(key)?.state !== "cyclic") links.set(key, { from, to, kind: "import", state });
  }
  return { external, links: [...links.values()] };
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
  const visible = new Set(references.values());
  const links = new Map<string, Link>();
  for (const { sourceId: from, targetId: to, kind, state } of graph.edges) {
    if (!to || !visible.has(from) || !visible.has(to)) continue;
    links.set(JSON.stringify([from, to]), { from, to, kind, state });
  }
  // Уточнения дополняют срез. Обратная стрелка не заменяет реальный вызов.
  for (const step of study.links) {
    const from = references.get(step.from)!;
    const to = references.get(step.to)!;
    const key = JSON.stringify([from, to]);
    if (from !== to && !links.has(key) && !links.has(JSON.stringify([to, from]))) {
      links.set(key, { from, to, kind: "annotation", state: "valid" });
    }
  }
  return [...links.values()];
}
