import type { ProjectGraph } from "../shared/index.js";
import dagre from "@dagrejs/dagre";

export type Link = {
  from: string;
  to: string;
  kind: "call" | "import" | "annotation";
  state: "valid" | "cyclic" | "broken";
};

type Point = { x: number; y: number };

function drawLink(link: Link, points: Point[]): SVGPathElement {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.dataset.source = link.from;
  path.dataset.target = link.to;
  path.setAttribute("d", "M" + points.map((point) => point.x + "," + point.y).join(" L"));
  path.setAttribute("marker-end", "url(#arrow)");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke-width", "1.5");
  const colors = { call: "#8fae9f", import: "#8895a7", annotation: "#ffd36a" };
  path.setAttribute("stroke", link.state === "valid" ? colors[link.kind] : "#ff947a");
  if (link.kind === "annotation" || link.state !== "valid") path.setAttribute("stroke-dasharray", "6 4");
  return path;
}

// Сжимаем только пустые промежутки, сохраняя порядок и общие оси узлов.
function compressGaps(values: number[], limit: number) {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const gaps: { start: number; end: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const start = sorted[i - 1]! + limit / 2;
    const end = sorted[i]! - limit / 2;
    if (end > start) gaps.push({ start, end });
  }
  return (value: number) => {
    let result = value - (sorted[0] ?? 0) + limit / 2;
    for (const { start, end } of gaps) {
      if (value <= start) break;
      result -= Math.min(value, end) - start;
    }
    return result;
  };
}

const layouts = new WeakMap<ProjectGraph, ReturnType<typeof buildLayout>>();

function projectLayout(project: ProjectGraph) {
  const cached = layouts.get(project);
  if (cached) return cached;
  const layout = buildLayout(project);
  layouts.set(project, layout);
  return layout;
}

function buildLayout(project: ProjectGraph) {
  // Раскладка зависит только от исходного проекта. Подписи и выбор шагов в неё не входят.
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 32, ranksep: 200, edgesep: 14, ranker: "longest-path" });
  const keys = new Map<string, string>();
  for (const node of project.nodes) {
    const key = "v" + keys.size;
    keys.set(node.id, key);
    graph.setNode(key, { width: 246, height: 320 });
  }
  for (const edge of project.edges) {
    if (!edge.targetId) continue;
    graph.setEdge(keys.get(edge.sourceId)!, keys.get(edge.targetId)!, {});
  }
  dagre.layout(graph);
  return { graph, keys };
}

function arrangeFiles(cards: Map<string, HTMLElement>, links: Link[], svg: HTMLElement): void {
  const imports = new dagre.graphlib.Graph();
  for (const id of cards.keys()) imports.setNode(id);
  for (const link of links) imports.setEdge(link.from, link.to);
  const components = dagre.graphlib.alg.components(imports);
  const isolated: string[] = [];
  const groups = [];
  for (const ids of components) {
    if (ids.length === 1 && !imports.hasEdge(ids[0]!, ids[0]!)) {
      isolated.push(ids[0]!);
      continue;
    }
    const graph = new dagre.graphlib.Graph();
    graph.setGraph({ rankdir: "LR", nodesep: 32, ranksep: 200, edgesep: 14 });
    for (const id of ids) {
      const card = cards.get(id)!;
      graph.setNode(id, { width: card.offsetWidth, height: card.offsetHeight });
      for (const edge of imports.outEdges(id)!) graph.setEdge(edge, {});
    }
    dagre.layout(graph);
    groups.push(graph);
  }

  const routes: { link: Link; points: Point[] }[] = [];
  const positions = new Map<string, { graph: dagre.graphlib.Graph; x: number; y: number }>();
  groups.sort((a, b) => b.graph().height! - a.graph().height!);
  const height = groups[0]?.graph().height ?? 0;
  let x = 0;
  let y = 0;
  let width = 0;
  for (const graph of groups) {
    if (y && y + graph.graph().height! > height) {
      x += width + 200;
      width = 0;
      y = 0;
    }
    for (const id of graph.nodes()) {
      const node = graph.node(id);
      const card = cards.get(id)!;
      card.style.left = x + node.x - node.width / 2 + "px";
      card.style.top = y + node.y - node.height / 2 + "px";
      positions.set(id, { graph, x, y });
    }
    width = Math.max(width, graph.graph().width!);
    y += graph.graph().height! + 100;
  }
  for (const link of links) {
    const group = positions.get(link.from)!;
    const points = group.graph.edge(link.from, link.to).points.map(point => ({
      x: group.x + point.x, y: group.y + point.y,
    }));
    routes.push({ link, points });
  }
  if (isolated.length) {
    const rowHeight = Math.max(...isolated.map(id => cards.get(id)!.offsetHeight)) + 32;
    const rows = Math.max(1, Math.min(Math.floor(height / rowHeight) || Infinity, Math.ceil(Math.sqrt(isolated.length))));
    isolated.forEach((id, index) => {
      const card = cards.get(id)!;
      card.style.left = x + width + 200 + Math.floor(index / rows) * (card.offsetWidth + 32) + "px";
      card.style.top = index % rows * rowHeight + "px";
    });
  }
  drawRoutes(routes, cards, svg);
}

export function arrange(cards: Map<string, HTMLElement>, links: Link[], project: ProjectGraph, allFiles = false, inStudy = false): void {
  const svg = document.getElementById("links")!;
  svg.querySelectorAll("path[data-source]").forEach((path) => path.remove());
  if (allFiles) return arrangeFiles(cards, links, svg);
  const { graph, keys } = projectLayout(project);
  const centers = [...cards.keys()].map(id => graph.node(keys.get(id)!));
  const projectX = compressGaps(centers.map(point => point.x), 446);
  const projectY = compressGaps(centers.map(point => point.y), 352);
  for (const [id, card] of cards) {
    const center = graph.node(keys.get(id)!);
    card.style.left = projectX(center.x) - center.width / 2 + "px";
    card.style.top = projectY(center.y) - center.height / 2 + "px";
    card.style.maxHeight = center.height + "px";
    card.style.overflow = "auto";
  }
  const routes: { link: Link; points: Point[] }[] = [];
  for (const link of links) {
    const edge = graph.edge(keys.get(link.from)!, keys.get(link.to)!);
    if (!inStudy && link.kind !== "annotation" && edge) {
      routes.push({ link, points: edge.points.map(({ x, y }) => ({ x: projectX(x), y: projectY(y) })) });
    } else {
      const path = drawLink(link, []);
      if (inStudy && link.kind !== "annotation" && edge) path.dataset.routing = "orthogonal";
      positionLink(path, cards.get(link.from)!, cards.get(link.to)!);
      svg.append(path);
    }
  }
  drawRoutes(routes, cards, svg);
}

function drawRoutes(routes: { link: Link; points: Point[] }[], cards: Map<string, HTMLElement>, svg: HTMLElement): void {
  routeLinks(routes, cards);
  for (const { link, points } of routes) {
    const path = drawLink(link, points);
    path.dataset.routing = "orthogonal";
    if (link.from === link.to) positionLink(path, cards.get(link.from)!, cards.get(link.to)!);
    path.classList.toggle("graphView__edge--dense", routes.length > 35);
    svg.append(path);
  }
}

function routeLinks(routes: { link: Link; points: Point[] }[], cards: Map<string, HTMLElement>): void {
  const ports = new Map<string, { point: Point; order: number }[]>();
  const channels = new Map<number, { start: Point; end: Point }[]>();
  for (const { link, points } of routes) {
    if (link.from === link.to) continue;
    for (const [id, point, next] of [
      [link.from, points[0]!, points[2]!],
      [link.to, points.at(-1)!, points.at(-3)!],
    ] as const) {
      const side = id + (point.x < next.x ? ":right" : ":left");
      if (!ports.has(side)) ports.set(side, []);
      ports.get(side)!.push({ point, order: next.y });
    }
  }
  // Распределяем стрелки по грани в порядке соседей, включая обратные импорты.
  for (const [side, group] of ports) {
    const card = cards.get(side.slice(0, side.lastIndexOf(":")))!;
    group.sort((a, b) => a.order - b.order);
    const step = Math.min(14, (card.offsetHeight - 14) / group.length);
    group.forEach(({ point }, index) => {
      point.y = card.offsetTop + card.offsetHeight / 2 + (index - (group.length - 1) / 2) * step;
      point.x = card.offsetLeft + (side.endsWith(":right") ? card.offsetWidth : 0);
    });
  }
  // У Dagre чётные точки проходят через свободные места в колонках,
  // нечётные лежат в промежутках, где можно безопасно повернуть.
  for (const route of routes) {
    if (route.link.from === route.link.to) continue;
    const points = route.points;
    route.points = [points[0]!];
    for (let i = 1; i < points.length - 1; i += 2) {
      const x = points[i]!.x;
      const start = { x, y: points[i - 1]!.y };
      const end = { x, y: points[i + 1]!.y };
      if (start.y === end.y) continue;
      if (!channels.has(x)) channels.set(x, []);
      channels.get(x)!.push(points[i - 1]!.x < points[i + 1]!.x ? { start, end } : { start: end, end: start });
      route.points.push(start, end);
    }
    route.points.push(points.at(-1)!);
  }
  for (const turns of channels.values()) {
    // Верхние линии поворачивают вверх первыми, нижние — вниз первыми.
    turns.sort((a, b) => {
      const down = a.start.y < a.end.y;
      if (down !== (b.start.y < b.end.y)) return down ? 1 : -1;
      return down ? b.start.y - a.start.y : a.start.y - b.start.y;
    });
    const step = Math.min(10, 160 / turns.length);
    turns.forEach(({ start, end }, index) => {
      start.x += (index - (turns.length - 1) / 2) * step;
      end.x = start.x;
    });
  }
}

// При ручном перемещении меняются только линии выбранного узла.
export function moveLinks(id: string, cards: Map<string, HTMLElement>): void {
  for (const path of document.querySelectorAll<SVGPathElement>("#links path[data-source]")) {
    if (path.dataset.source !== id && path.dataset.target !== id) continue;
    positionLink(path, cards.get(path.dataset.source!)!, cards.get(path.dataset.target!)!);
  }
}

function positionLink(path: SVGPathElement, source: HTMLElement, target: HTMLElement): void {
  if (path.dataset.routing === "orthogonal") {
    const reverse = source.offsetLeft > target.offsetLeft;
    const x1 = source.offsetLeft + (reverse ? 0 : source.offsetWidth);
    const x2 = target.offsetLeft + (reverse ? target.offsetWidth : 0);
    const y1 = source.offsetTop + source.offsetHeight / 2;
    const y2 = target.offsetTop + target.offsetHeight / 2;
    if (source === target) {
      path.setAttribute("d", `M${x1} ${y1 - 14} h32 v28 h-32`);
    } else if (reverse ? x1 - x2 > 32 : x2 - x1 > 32) {
      path.setAttribute("d", `M${x1} ${y1} H${(x1 + x2) / 2} V${y2} H${x2}`);
    } else {
      const right = Math.max(source.offsetLeft + source.offsetWidth, target.offsetLeft + target.offsetWidth);
      path.setAttribute("d", `M${source.offsetLeft + source.offsetWidth} ${y1} H${right + 32} V${y2} H${target.offsetLeft + target.offsetWidth}`);
    }
    return;
  }
  if (source.offsetLeft === target.offsetLeft && source.offsetTop > target.offsetTop) {
    const x = source.offsetLeft;
    const y1 = source.offsetTop + source.offsetHeight / 2;
    const y2 = target.offsetTop + target.offsetHeight / 2;
    const bend = x - 44 - Math.min(120, (y1 - y2) / 4);
    path.setAttribute("d", `M${x} ${y1} C${bend} ${y1} ${bend} ${y2} ${x} ${y2}`);
    return;
  }
  const startX = source.offsetLeft + (source.offsetLeft <= target.offsetLeft ? source.offsetWidth : 0);
  const endX = target.offsetLeft + (source.offsetLeft >= target.offsetLeft ? target.offsetWidth : 0);
  const startY = source.offsetTop + source.offsetHeight / 2;
  const endY = target.offsetTop + target.offsetHeight / 2;
  const middle = source.offsetLeft === target.offsetLeft ? startX + 44 + Math.min(120, Math.abs(startY - endY) / 4) : (startX + endX) / 2;
  const curve = source === target ? `M${startX} ${startY - 14} c56 -36 56 64 0 28`
    : `M${startX} ${startY} C${middle} ${startY} ${middle} ${endY} ${endX} ${endY}`;
  path.setAttribute("d", curve);
}
