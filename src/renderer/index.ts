import type {
  CodeElementKind,
  DependencyKind,
  DependencyState,
  GraphEdge,
  ProjectGraph,
} from "../shared/index.js";

export type ConnectionItem = {
  readonly elementName: string;
  readonly kind: DependencyKind;
  readonly state: DependencyState;
};

export type IGraphView = {
  highlightElements(selectedElementId: string, connectedElementIds: string[]): void;
  resetHighlight(): void;
};

export type IElementSelectionManager = {
  selectElement(elementId: string): void;
  clearSelection(): void;
};

export type IElementDetailsPanel = {
  showElementDetails(
    elementName: string,
    elementKind: CodeElementKind,
    filePath: string,
    line: number,
    incoming: ConnectionItem[],
    outgoing: ConnectionItem[],
  ): void;
  hide(): void;
};

export function getIncomingEdges(projectGraph: ProjectGraph, elementId: string): GraphEdge[] {
  return projectGraph.edges.filter((edge) => edge.targetId === elementId);
}

export function getOutgoingEdges(projectGraph: ProjectGraph, elementId: string): GraphEdge[] {
  return projectGraph.edges.filter((edge) => edge.sourceId === elementId);
}

export class ElementSelectionManager implements IElementSelectionManager {
  private readonly projectGraph: ProjectGraph;
  private readonly graphView: IGraphView;
  private readonly detailsPanel: IElementDetailsPanel;
  private readonly elementNames: Map<string, string>;

  constructor(projectGraph: ProjectGraph, graphView: IGraphView, detailsPanel: IElementDetailsPanel) {
    this.projectGraph = projectGraph;
    this.graphView = graphView;
    this.detailsPanel = detailsPanel;
    this.elementNames = new Map(projectGraph.nodes.map((element) => [element.id, element.name]));
  }

  selectElement(elementId: string): void {
    const element = this.projectGraph.nodes.find((node) => node.id === elementId);
    if (!element) return;

    const incomingEdges = getIncomingEdges(this.projectGraph, elementId);
    const outgoingEdges = getOutgoingEdges(this.projectGraph, elementId);
    const connectedElementIds = new Set(incomingEdges.map((edge) => edge.sourceId));

    for (const edge of outgoingEdges) {
      if (edge.targetId !== null) connectedElementIds.add(edge.targetId);
    }
    connectedElementIds.delete(elementId);

    const incoming = incomingEdges.map((edge) => ({
      elementName: this.elementNames.get(edge.sourceId) ?? edge.sourceId,
      kind: edge.kind,
      state: edge.state,
    }));
    const outgoing = outgoingEdges.map((edge) => ({
      elementName: (edge.targetId === null ? undefined : this.elementNames.get(edge.targetId)) ?? edge.targetReference,
      kind: edge.kind,
      state: edge.state,
    }));

    this.graphView.highlightElements(elementId, [...connectedElementIds]);
    this.detailsPanel.showElementDetails(element.name, element.kind, element.filePath, element.line, incoming, outgoing);
  }

  clearSelection(): void {
    this.graphView.resetHighlight();
    this.detailsPanel.hide();
  }
}

export class GraphView implements IGraphView {
  private readonly graphElement: HTMLElement;
  private readonly nodes: NodeListOf<SVGGElement>;
  private readonly edges: NodeListOf<SVGGElement>;

  constructor(graphElement: HTMLElement) {
    this.graphElement = graphElement;
    this.nodes = graphElement.querySelectorAll<SVGGElement>(".graphView__node");
    this.edges = graphElement.querySelectorAll<SVGGElement>(".graphView__edge");
  }

  connectSelection(selectionManager: IElementSelectionManager): void {
    this.graphElement.addEventListener("click", (event) => {
      const target = event.target;
      const node = target instanceof Element ? target.closest<SVGGElement>(".graphView__node") : null;
      const elementId = node?.dataset.elementId;
      if (elementId) {
        selectionManager.selectElement(elementId);
      } else {
        selectionManager.clearSelection();
      }
    });
    this.graphElement.addEventListener("keydown", (event) => {
      if (event.key === "Escape") selectionManager.clearSelection();
      if (event.key !== "Enter" && event.key !== " ") return;

      const target = event.target;
      const elementId = target instanceof SVGElement ? target.dataset.elementId : undefined;
      if (elementId) {
        event.preventDefault();
        selectionManager.selectElement(elementId);
      }
    });
  }

  highlightElements(selectedElementId: string, connectedElementIds: string[]): void {
    const connectedIds = new Set(connectedElementIds);
    for (const node of this.nodes) {
      const elementId = node.dataset.elementId ?? "";
      const isSelected = elementId === selectedElementId;
      node.classList.toggle("graphView__node--selected", isSelected);
      node.classList.toggle("graphView__node--muted", !isSelected && !connectedIds.has(elementId));
      node.setAttribute("aria-pressed", String(isSelected));
    }
    for (const edge of this.edges) {
      const isConnected = edge.dataset.sourceId === selectedElementId || edge.dataset.targetId === selectedElementId;
      edge.classList.toggle("graphView__edge--muted", !isConnected);
    }
  }

  resetHighlight(): void {
    for (const node of this.nodes) {
      node.classList.remove("graphView__node--selected", "graphView__node--muted");
      node.setAttribute("aria-pressed", "false");
    }
    for (const edge of this.edges) {
      edge.classList.remove("graphView__edge--muted");
    }
  }
}

const elementKinds = { module: "Модуль", class: "Класс", function: "Функция", method: "Метод" };
const dependencyKinds = { import: "импорт", call: "вызов" };
const dependencyStates = { valid: "корректная", broken: "сломанная", cyclic: "циклическая" };

export class ElementDetailsPanel implements IElementDetailsPanel {
  private readonly panelElement: HTMLElement;
  private readonly connectionLimit: number;

  constructor(panelElement: HTMLElement) {
    this.panelElement = panelElement;
    this.connectionLimit = 20;
  }

  showElementDetails(
    elementName: string,
    elementKind: CodeElementKind,
    filePath: string,
    line: number,
    incoming: ConnectionItem[],
    outgoing: ConnectionItem[],
  ): void {
    const document = this.panelElement.ownerDocument;
    const title = document.createElement("h2");
    title.textContent = elementName;
    const location = document.createElement("p");
    location.textContent = `${elementKinds[elementKind]} · ${filePath}:${line}`;

    this.panelElement.replaceChildren(
      title,
      location,
      this.createConnectionList("Входящие связи", incoming),
      this.createConnectionList("Исходящие связи", outgoing),
    );
    this.panelElement.hidden = false;
  }

  hide(): void {
    this.panelElement.hidden = true;
  }

  private createConnectionList(title: string, connections: ConnectionItem[]): HTMLElement {
    const document = this.panelElement.ownerDocument;
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = `${title} (${connections.length})`;
    section.append(heading);

    if (connections.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "Нет связей";
      section.append(empty);
      return section;
    }

    const list = document.createElement("ul");
    for (const connection of connections.slice(0, this.connectionLimit)) {
      const item = document.createElement("li");
      item.textContent = `${connection.elementName} · ${dependencyKinds[connection.kind]} · ${dependencyStates[connection.state]}`;
      list.append(item);
    }
    section.append(list);
    if (connections.length > this.connectionLimit) {
      const remaining = document.createElement("p");
      remaining.textContent = `Показано ${this.connectionLimit} из ${connections.length}`;
      section.append(remaining);
    }
    return section;
  }
}

function mountProjectGraph(document: Document): void {
  const graphElement = document.querySelector<HTMLElement>(".graphView");
  const panelElement = document.querySelector<HTMLElement>(".elementDetailsPanel");
  const graphData = document.querySelector("#projectGraph")?.textContent;
  if (!graphElement || !panelElement || !graphData) return;

  // JSON записывается генератором страницы из ProjectGraph.
  const projectGraph = JSON.parse(graphData) as ProjectGraph;
  const graphView = new GraphView(graphElement);
  const selectionManager = new ElementSelectionManager(
    projectGraph, graphView, new ElementDetailsPanel(panelElement),
  );
  graphView.connectSelection(selectionManager);
}

if (typeof document !== "undefined") mountProjectGraph(document);
