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

// Dagre вычисляет центр узла и точки обхода остальных карточек.
export function arrange(cards: Map<string, HTMLElement>, links: Link[]): void {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: "LR", nodesep: 32, ranksep: 50, edgesep: 14 });
  const keys = new Map<string, string>();
  for (const [id, card] of cards) {
    const key = "v" + keys.size;
    keys.set(id, key);
    graph.setNode(key, { width: card.offsetWidth, height: card.offsetHeight });
  }
  links.forEach((link, index) => {
    const from = keys.get(link.from);
    const to = keys.get(link.to);
    if (from && to) graph.setEdge(from, to, {}, String(index));
  });
  dagre.layout(graph);
  for (const [id, card] of cards) {
    const center = graph.node(keys.get(id)!);
    card.style.left = center.x - card.offsetWidth / 2 + "px";
    card.style.top = center.y - card.offsetHeight / 2 + "px";
  }
  const svg = document.getElementById("links")!;
  svg.querySelectorAll("path[data-source]").forEach((path) => path.remove());
  for (const edge of graph.edges()) {
    const link = links[Number(edge.name)]!;
    const path = drawLink(link, graph.edge(edge).points);
    path.classList.toggle("graphView__edge--dense", links.length > 35);
    svg.append(path);
  }
}

// При ручном перемещении меняются только линии выбранного узла.
export function moveLinks(id: string, cards: Map<string, HTMLElement>): void {
  for (const path of document.querySelectorAll<SVGPathElement>("#links path[data-source]")) {
    if (path.dataset.source !== id && path.dataset.target !== id) continue;
    const source = cards.get(path.dataset.source!)!;
    const target = cards.get(path.dataset.target!)!;
    const startX = source.offsetLeft + (source.offsetLeft <= target.offsetLeft ? source.offsetWidth : 0);
    const endX = target.offsetLeft + (source.offsetLeft >= target.offsetLeft ? target.offsetWidth : 0);
    const startY = source.offsetTop + source.offsetHeight / 2;
    const endY = target.offsetTop + target.offsetHeight / 2;
    const middle = source.offsetLeft === target.offsetLeft ? startX + 44 : (startX + endX) / 2;
    const curve = source === target ? `M${startX} ${startY - 14} c56 -36 56 64 0 28`
      : `M${startX} ${startY} C${middle} ${startY} ${middle} ${endY} ${endX} ${endY}`;
    path.setAttribute("d", curve);
  }
}
