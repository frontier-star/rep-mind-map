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

export function arrange(cards: Map<string, HTMLElement>, links: Link[], project: ProjectGraph): void {
  const svg = document.getElementById("links")!;
  svg.querySelectorAll("path[data-source]").forEach((path) => path.remove());
  const overview = !!cards.values().next().value?.classList.contains("graphPage__card--folder");
  if (overview) {
    // Первый уровень читается слева направо независимо от порядка обхода файлов.
    const folders = [...cards].sort(([a], [b]) => a.localeCompare(b));
    let x = 0;
    for (const entry of folders) {
      const card = entry[1];
      card.style.left = x + "px";
      card.style.top = "0px";
      x += card.offsetWidth + 48;
    }
    for (const link of links) {
      const path = drawLink(link, []);
      positionLink(path, cards.get(link.from)!, cards.get(link.to)!);
      path.classList.toggle("graphView__edge--on-demand", links.length > 10);
      svg.append(path);
    }
    return;
  }
  if ([...cards.values()].some(card => card.dataset.side || card.classList.contains("graphPage__card--local"))) {
    arrangeFolder(cards, links, svg);
    return;
  }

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
    if (link.kind !== "annotation" && edge) {
      routes.push({ link, points: edge.points.map(({ x, y }) => ({ x: projectX(x), y: projectY(y) })) });
    } else {
      const path = drawLink(link, []);
      positionLink(path, cards.get(link.from)!, cards.get(link.to)!);
      svg.append(path);
    }
  }
  routeLinks(routes, cards);
  for (const { link, points } of routes) {
    const path = drawLink(link, points);
    path.dataset.routing = "orthogonal";
    if (link.from === link.to) positionLink(path, cards.get(link.from)!, cards.get(link.to)!);
    path.classList.toggle("graphView__edge--dense", links.length > 35);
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

function arrangeFolder(cards: Map<string, HTMLElement>, links: Link[], svg: HTMLElement): void {
  const items = [...cards.values()];
  const local = items.filter(card => !card.dataset.side);
  const left = items.filter(card => card.dataset.side === "left");
  const right = items.filter(card => card.dataset.side === "right");
  const columns = [left, local, right];
  const heights = columns.map(column => column.reduce((sum, card) => sum + card.offsetHeight, 0));
  const spacing = 14;
  const height = Math.max(...columns.map((column, i) => heights[i]! + spacing * (column.length - 1)));

  // Соседние модули располагаем рядом, внешние группы — напротив связанных файлов.
  const neighbors = new Map(items.map(card => [card, new Set<HTMLElement>()]));
  for (const { from, to } of links) {
    const source = cards.get(from)!;
    const target = cards.get(to)!;
    neighbors.get(source)!.add(target);
    neighbors.get(target)!.add(source);
  }
  const remaining = new Set(local);
  local.length = 0;
  for (const first of remaining) {
    const queue = new Set([first]);
    for (const card of queue) {
      remaining.delete(card);
      local.push(card);
      for (const next of neighbors.get(card)!) if (remaining.has(next)) queue.add(next);
    }
  }
  const rows = new Map(local.map((card, index) => [card, index]));
  function averageRow(card: HTMLElement): number {
    const adjacent = [...neighbors.get(card)!].filter(item => rows.has(item));
    if (!adjacent.length) return local.length / 2;
    return adjacent.reduce((sum, item) => sum + rows.get(item)!, 0) / adjacent.length;
  }
  for (const column of [left, right]) column.sort((a, b) => averageRow(a) - averageRow(b));
  let x = 0;
  columns.forEach((column, i) => {
    if (!column.length) return;
    const gap = Math.min(90, (height - heights[i]!) / Math.max(1, column.length - 1));
    let y = (height - heights[i]! - gap * (column.length - 1)) / 2;
    for (const card of column) {
      card.style.left = x + "px";
      card.style.top = y + "px";
      y += card.offsetHeight + gap;
    }
    x += column[0]!.offsetWidth + 220;
  });
  for (const link of links) {
    const source = cards.get(link.from)!;
    const target = cards.get(link.to)!;
    const path = drawLink(link, []);
    // Прямые импорты между крайними колонками проходят в просветах между папками.
    if (source.dataset.side && target.dataset.side && local.length) {
      const start = source.offsetLeft + source.offsetWidth;
      const end = target.offsetLeft;
      const y1 = source.offsetTop + source.offsetHeight / 2;
      const y2 = target.offsetTop + target.offsetHeight / 2;
      const gaps = local.map(card => card.offsetTop - spacing / 2);
      const last = local[local.length - 1]!;
      gaps.push(last.offsetTop + last.offsetHeight + spacing / 2);
      const distance = (y: number) => Math.abs(y - (y1 + y2) / 2);
      const y = gaps.reduce((a, b) => distance(a) < distance(b) ? a : b);
      path.setAttribute("d", `M${start} ${y1} C${start + 90} ${y1} ${start + 90} ${y} ${start + 180} ${y} H${end - 180} C${end - 90} ${y} ${end - 90} ${y2} ${end} ${y2}`);
    } else {
      positionLink(path, source, target);
    }
    if (links.length > 20 && (source.dataset.side || target.dataset.side)) {
      path.classList.add("graphView__edge--on-demand");
    }
    svg.append(path);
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
  if (source !== target && source.classList.contains("graphPage__card--folder")) {
    const x1 = source.offsetLeft + source.offsetWidth / 2;
    const x2 = target.offsetLeft + target.offsetWidth / 2;
    const y1 = source.offsetTop + (x1 < x2 ? source.offsetHeight : 0);
    const y2 = target.offsetTop + (x1 < x2 ? target.offsetHeight : 0);
    const bend = (x1 < x2 ? 1 : -1) * (32 + Math.abs(x2 - x1) / 12);
    path.setAttribute("d", `M${x1} ${y1} C${x1} ${y1 + bend} ${x2} ${y2 + bend} ${x2} ${y2}`);
    return;
  }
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
