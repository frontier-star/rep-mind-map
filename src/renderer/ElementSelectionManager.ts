import type {
  CodeElementKind,
  DependencyKind,
  DependencyState,
  GraphEdge,
  ProjectGraph,
  GraphNode,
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
  private readonly elements: Map<string, GraphNode>;

  constructor(projectGraph: ProjectGraph, graphView: IGraphView, detailsPanel: IElementDetailsPanel) {
    this.projectGraph = projectGraph;
    this.graphView = graphView;
    this.detailsPanel = detailsPanel;
    this.elements = new Map(projectGraph.nodes.map((node) => [node.id, node]));
  }

  selectElement(elementId: string): void {
    const element = this.elements.get(elementId);
    if (!element) return;

    const incomingEdges = getIncomingEdges(this.projectGraph, elementId);
    const outgoingEdges = getOutgoingEdges(this.projectGraph, elementId);
    const connectedElementIds = new Set(incomingEdges.map((edge) => edge.sourceId));

    for (const edge of outgoingEdges) {
      if (edge.targetId !== null) connectedElementIds.add(edge.targetId);
    }
    connectedElementIds.delete(elementId);

    const incoming = incomingEdges.map((edge) => ({
      elementName: this.elementName(edge.sourceId, edge.sourceId),
      kind: edge.kind,
      state: edge.state,
    }));
    const outgoing = outgoingEdges.map((edge) => ({
      elementName: this.elementName(edge.targetId, edge.targetReference),
      kind: edge.kind,
      state: edge.state,
    }));

    this.graphView.highlightElements(elementId, [...connectedElementIds]);
    this.detailsPanel.showElementDetails(element.name, element.kind, element.filePath, element.line, incoming, outgoing);
  }

  private elementName(id: string | null, reference: string): string {
    const node = id && this.elements.get(id);
    if (!node) return reference;
    if (node.kind === "module") return node.filePath;
    const parent = node.parentId && this.elements.get(node.parentId);
    return parent && parent.kind === "class" ? parent.name + "." + node.name : node.name;
  }

  clearSelection(): void {
    this.graphView.resetHighlight();
    this.detailsPanel.hide();
  }
}
