import type { GraphEdge, GraphNode, Investigation, ProjectGraph } from "../shared/index.js";
import type { IGraphView, IElementSelectionManager } from "./ElementSelectionManager.js";
import { folderLinks, getFolderMap, getRootMap, groupFiles, investigationLinks, type Direction } from "./dependencies.js";
import { cardElement, elementKinds, nameOf, nodeButton, showTree } from "./elements.js";
import { arrange, type Link } from "./layout.js";
import { bindViewport } from "./viewport.js";

export class GraphView implements IGraphView {
  private readonly graph: ProjectGraph;
  private readonly nodes: Map<string, GraphNode>;
  private readonly cards: Map<string, HTMLElement>;
  private readonly issues: Set<string>;
  private readonly canvas: HTMLElement;
  private readonly trail: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly fit: () => void;
  private readonly files: GraphNode[];
  private readonly folders: Map<string, GraphNode[]>;
  private readonly children: Map<string, GraphNode[]>;
  private root: GraphNode | undefined;
  private direction: Direction;
  private grouped: boolean;
  private selected: string | undefined;
  private investigation?: Investigation;
  private selection!: IElementSelectionManager;

  constructor(graph: ProjectGraph) {
    this.graph = graph;
    this.nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    this.files = graph.nodes.filter((node) => node.kind === "module");
    this.folders = groupFiles(this.files);
    this.children = new Map();
    for (const node of graph.nodes) {
      if (!node.parentId) continue;
      const children = this.children.get(node.parentId) ?? [];
      children.push(node);
      this.children.set(node.parentId, children);
    }
    this.cards = new Map();
    this.issues = new Set();
    for (const edge of graph.edges) {
      if (edge.state === "valid") continue;
      this.issues.add(edge.sourceId);
      if (edge.targetId) this.issues.add(edge.targetId);
    }
    this.canvas = document.getElementById("canvas")!;
    this.trail = document.getElementById("trail")!;
    this.summary = document.getElementById("summary")!;
    this.fit = bindViewport(this.canvas, this.cards);
    this.direction = "outgoing";
    this.grouped = this.canGroup();
  }

  connectSelection(selectionManager: IElementSelectionManager): void {
    this.selection = selectionManager;
    const tree = document.getElementById("tree")!;
    const issues = document.getElementById("issues")!;
    const refresh = () => this.refreshTree();
    document.getElementById("search")!.oninput = refresh;
    document.getElementById("filter")!.onchange = refresh;
    issues.onclick = () => {
      issues.setAttribute("aria-pressed", String(issues.getAttribute("aria-pressed") !== "true"));
      document.body.classList.remove("graphPage--hidden");
      refresh();
    };
    document.getElementById("menu")!.onclick = () => document.body.classList.toggle("graphPage--hidden");
    document.getElementById("overview")!.onclick = () => this.overview();
    document.getElementById("study")!.onclick = () => this.navigate("study");
    tree.oncontextmenu = (event) => this.openRootMenu(event);
    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>("button[data-id]");
      if (button) this.navigate(button.dataset.id!);
      else if (this.canvas.contains(event.target) && !event.target.closest(".graphPage__card")) this.clear();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !document.querySelector(":popover-open")) this.clear();
    });
    window.onhashchange = () => this.restore();
    this.overview(false);
    if (location.hash) this.restore();
    this.listenForUpdates();
  }

  highlightElements(selectedElementId: string, connectedElementIds: string[]): void {
    const node = this.nodes.get(selectedElementId);
    if (!node) return;
    this.selected = node.id;
    const visible = [...this.cards.values()].some((card) => card.dataset.node === node.id);
    if (!visible) {
      document.getElementById("study")!.setAttribute("aria-pressed", "false");
      const ids = new Set([node.id, ...connectedElementIds]);
      const nodes = this.graph.nodes.filter((item) => ids.has(item.id));
      const edges = this.graph.edges.filter((edge) => edge.sourceId === node.id || edge.targetId === node.id);
      this.showNodes(nodes, edges);
    }
    const neighbors = new Set(connectedElementIds);
    for (const link of this.canvas.querySelectorAll<SVGPathElement>("path[data-source]")) {
      if (link.dataset.source === node.id) neighbors.add(link.dataset.target!);
      if (link.dataset.target === node.id) neighbors.add(link.dataset.source!);
    }
    for (const [key, card] of this.cards) {
      const id = card.dataset.node ?? key;
      const active = id === node.id;
      card.classList.toggle("graphPage__card--active", active);
      card.classList.toggle("graphPage__card--muted", !active && !neighbors.has(id));
      card.querySelector("button")?.setAttribute("aria-pressed", String(active));
    }
    this.highlightLinks(node.id);
    this.trail.replaceChildren();
    for (const item of this.path(node)) this.trail.append(nodeButton(item));
    if (node !== this.root) this.trail.append(this.rootButton(node));
    this.summary.textContent = node.filePath + ":" + node.line + " · Esc — снять выделение";
    this.refreshTree();
    document.body.classList.remove("graphPage--hidden");
  }

  resetHighlight(): void {
    this.selected = undefined;
    for (const card of this.cards.values()) {
      card.classList.remove("graphPage__card--active", "graphPage__card--muted");
      card.querySelector("button")?.removeAttribute("aria-pressed");
    }
    this.highlightLinks();
    this.showControls();
    this.refreshTree();
  }

  private refreshTree(): void {
    const active = this.selected ? this.nodes.get(this.selected) : this.root;
    showTree(this.files, this.children, active, this.issues);
  }

  private path(node: GraphNode): GraphNode[] {
    const path = [node];
    while (node.parentId) {
      node = this.nodes.get(node.parentId)!;
      path.unshift(node);
    }
    return path;
  }

  private navigate(id: string): void {
    if (location.hash === "#" + encodeURIComponent(id)) this.restore();
    else location.hash = encodeURIComponent(id);
  }

  private restore(): void {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id === "study" && this.investigation) this.showStudy(this.investigation);
    else if (id) this.selection.selectElement(id);
    else this.selection.clearSelection();
  }

  private clear(): void {
    if (!this.selected) return;
    history.replaceState(null, "", location.pathname + (this.inStudy() ? "#study" : ""));
    this.selection.clearSelection();
  }

  private rootButton(node: GraphNode): HTMLButtonElement {
    const button = document.createElement("button");
    button.textContent = "Назначить корнем";
    button.onclick = () => {
      this.root = node;
      this.overview();
    };
    return button;
  }

  private openRootMenu(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLButtonElement>("button[data-id]")?.dataset.id;
    const node = id && this.nodes.get(id);
    if (!node) return;
    event.preventDefault();
    const menu = this.rootButton(node);
    menu.popover = "auto";
    document.body.append(menu);
    menu.addEventListener("click", () => menu.hidePopover());
    menu.ontoggle = () => {
      if (!menu.matches(":popover-open")) menu.remove();
    };
    menu.showPopover();
    menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth)) + "px";
    menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight)) + "px";
    menu.focus();
  }

  private showControls(): void {
    this.trail.replaceChildren();
    if (this.inStudy() && this.investigation) {
      this.trail.textContent = this.investigation.title;
      this.summary.textContent = "Сплошная линия — связь из кода · Жёлтый пунктир — пояснение агента";
      return;
    }
    this.summary.textContent = "Выберите элемент, чтобы увидеть входящие и исходящие связи";
    if (this.root) {
      const direction = document.createElement("select");
      direction.setAttribute("aria-label", "Направление связей");
      direction.add(new Option("Исходящие", "outgoing"));
      direction.add(new Option("Входящие", "incoming"));
      direction.add(new Option("Оба направления", "both"));
      direction.value = this.direction;
      direction.onchange = () => {
        this.direction = direction.value as Direction;
        this.overview();
      };
      const reset = document.createElement("button");
      reset.textContent = "Сбросить корень";
      reset.onclick = () => {
        this.root = undefined;
        this.overview();
      };
      this.trail.append(nodeButton(this.root), direction, reset);
    } else if (this.canGroup()) {
      const toggle = document.createElement("button");
      toggle.textContent = this.grouped ? "Все файлы" : "По папкам";
      toggle.onclick = () => {
        this.grouped = !this.grouped;
        this.overview();
      };
      this.trail.append(toggle);
    }
  }

  private canGroup(): boolean {
    return this.files.length > 20 && this.folders.size > 1;
  }

  private overview(resetUrl = true): void {
    if (resetUrl && location.hash) history.pushState(null, "", location.pathname);
    document.getElementById("study")!.setAttribute("aria-pressed", "false");
    this.selection.clearSelection();
    if (this.root) {
      const map = getRootMap(this.graph, this.root, this.direction);
      this.showNodes(map.nodes, map.edges);
      return;
    }
    const imports = this.graph.edges.filter((edge) => edge.kind === "import");
    if (!this.grouped) {
      this.showNodes(this.files, imports);
      return;
    }
    const links = folderLinks(this.folders, imports);
    const incoming = new Map<string, number>();
    const outgoing = new Map<string, number>();
    for (const { from, to } of links) {
      outgoing.set(from, (outgoing.get(from) ?? 0) + 1);
      incoming.set(to, (incoming.get(to) ?? 0) + 1);
    }
    this.cards.clear();
    for (const [folder, items] of this.folders) {
      const button = document.createElement("button");
      button.dataset.kind = "module";
      button.textContent = folder;
      button.onclick = () => this.showFolder(folder, imports);
      const inputs = incoming.get(folder) ?? 0;
      const outputs = outgoing.get(folder) ?? 0;
      const card = cardElement("Папка", button, "Файлы · " + items.length + "   → " + outputs + "   ← " + inputs);
      if (!inputs && outputs) card.dataset.side = "left";
      if (inputs && !outputs) card.dataset.side = "right";
      button.onfocus = () => this.highlightLinks(folder);
      button.onblur = () => this.highlightLinks();
      card.classList.add("graphPage__card--folder");
      this.cards.set(folder, card);
    }
    this.draw(links);
    this.summary.textContent = "→ Импортирует папок · ← Импортируют эту папку · Наведите для просмотра связей";
  }

  private showFolder(folder: string, imports: GraphEdge[]): void {
    this.clear();
    const files = this.folders.get(folder)!;
    const { external, links } = getFolderMap(files, imports, this.nodes);
    this.cards.clear();
    this.addNodes(files, links, folder);
    for (const [key, group] of external) {
      const files = [...group.files];
      const button = document.createElement("button");
      button.dataset.kind = "module";
      button.textContent = files.length === 1 ? files[0]!.filePath : group.folder;
      button.title = files.map(file => file.filePath).join("\n");
      if (files.length === 1) button.dataset.id = files[0]!.id;
      else button.onclick = () => this.showFolder(group.folder, imports);
      const label = group.incoming ? "Кто импортирует" : "Зависимость";
      const card = cardElement(label, button, files.length === 1 ? "" : "Связанных файлов · " + files.length);
      card.dataset.side = group.incoming ? "left" : "right";
      card.classList.add("graphPage__card--external");
      this.cards.set(key, card);
    }
    this.draw(links);
    this.summary.textContent = folder + " · Наведите на карточку, чтобы увидеть её связи";
  }

  private addNodes(nodes: GraphNode[], links: Link[], folder?: string): void {
    for (const node of nodes) {
      const button = nodeButton(node);
      if (folder) button.textContent = node.name;
      const parent = node.parentId && this.nodes.get(node.parentId);
      if (parent && parent.kind === "class") button.replaceChildren(parent.name + ".", document.createElement("wbr"), node.name);
      const children = this.children.get(node.id) ?? [];
      const detail = node.kind === "module" ? "Элементы · " + children.length : node.filePath + ":" + node.line;
      const card = cardElement(folder ?? elementKinds[node.kind], button, detail);
      if (folder) card.classList.add("graphPage__card--local");
      card.dataset.node = node.id;
      card.classList.toggle("graphPage__card--issue", this.issues.has(node.id));
      if (children.length) {
        const contents = document.createElement("details");
        const title = document.createElement("summary");
        title.textContent = "Содержимое";
        contents.append(title, ...children.map(nodeButton));
        contents.ontoggle = () => {
          if (!contents.isConnected) return;
          arrange(this.cards, links, this.graph);
          this.highlightLinks(this.selected);
          this.fit();
        };
        card.append(contents);
      }
      this.cards.set(node.id, card);
    }
  }

  private showNodes(nodes: GraphNode[], edges: GraphEdge[]): void {
    this.cards.clear();
    const links: Link[] = [];
    this.addNodes(nodes, links);
    for (const edge of edges) {
      if (!edge.targetId) continue;
      links.push({ from: edge.sourceId, to: edge.targetId, kind: edge.kind, state: edge.state });
    }
    this.draw(links);
  }

  private draw(links: Link[]): void {
    const container = document.getElementById("cards")!;
    container.replaceChildren(...this.cards.values());
    for (const [id, card] of this.cards) {
      card.dataset.id = id;
      card.onpointerenter = () => { if (!this.selected) this.highlightLinks(id); };
      card.onpointerleave = () => { if (!this.selected) this.highlightLinks(); };
    }
    arrange(this.cards, links, this.graph);
    this.fit();
  }

  private highlightLinks(id?: string): void {
    for (const path of this.canvas.querySelectorAll<SVGPathElement>("path[data-source]")) {
      const from = path.dataset.source!;
      const to = path.dataset.target!;
      const active = this.selected
        ? this.cards.get(from)?.dataset.node === id || this.cards.get(to)?.dataset.node === id
        : from === id || to === id;
      path.classList.toggle("graphView__edge--active", active);
      path.classList.toggle("graphView__edge--muted", !!id && !active);
    }
  }

  private inStudy(): boolean {
    return document.getElementById("study")!.getAttribute("aria-pressed") === "true";
  }

  private showStudy(study: Investigation): void {
    document.getElementById("study")!.setAttribute("aria-pressed", "true");
    this.selection.clearSelection();
    this.cards.clear();
    for (const step of study.steps) {
      const node = this.nodes.get(step.nodeId)!;
      const button = nodeButton(node);
      button.textContent = step.title;
      const detail = node.filePath + ":" + (step.line ?? node.line);
      const card = cardElement(nameOf(node), button, detail, step.note);
      card.dataset.node = node.id;
      const existing = this.cards.get(node.id);
      if (existing) existing.append(...card.children);
      else this.cards.set(node.id, card);
    }
    this.draw(investigationLinks(study, this.graph));
  }

  private listenForUpdates(): void {
    if (location.protocol !== "http:" || !/^\/graphs\/\d+\/view$/.test(location.pathname)) return;
    const events = new EventSource("events");
    events.onmessage = (event) => {
      if (JSON.stringify(this.investigation) === event.data) return;
      const study: Investigation | null = JSON.parse(event.data);
      if (!study) return;
      this.investigation = study;
      document.getElementById("study")!.hidden = false;
      if (!location.hash || location.hash === "#study") {
        history.replaceState(null, "", "#study");
        this.showStudy(study);
      } else {
        this.navigate("study");
      }
    };
    events.onerror = () => { this.summary.textContent = "Соединение прервано. Ожидается переподключение."; };
  }
}
