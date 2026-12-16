import type { ProjectGraph } from "../shared/index.js";
import { ElementDetailsPanel } from "./ElementDetailsPanel.js";
import { ElementSelectionManager } from "./ElementSelectionManager.js";
import { GraphView } from "./GraphView.js";

export { GraphView, ElementSelectionManager, ElementDetailsPanel };
export type { IGraphView, IElementSelectionManager, IElementDetailsPanel, ConnectionItem } from "./ElementSelectionManager.js";

function mountProjectGraph(): void {
  const data = document.querySelector("#projectGraph")?.textContent;
  const panel = document.querySelector<HTMLElement>(".elementDetailsPanel");
  if (!data || !panel) return;

  const graph: ProjectGraph = JSON.parse(data);
  const view = new GraphView(graph);
  const details = new ElementDetailsPanel(panel);
  const selection = new ElementSelectionManager(graph, view, details);
  view.connectSelection(selection);
}

if (typeof document !== "undefined") mountProjectGraph();
