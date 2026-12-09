import { describe, expect, it, vi } from "vitest";
import type { GraphNode, ProjectGraph } from "../shared/index.js";
import { ElementSelectionManager } from "./index.js";

describe("ElementSelectionManager", () => {
  it("передаёт направление и состояние связей в панель и сбрасывает выбор", () => {
    const nodes = ["entry", "selected", "target"].map<GraphNode>((id) => ({
      id,
      name: id.toUpperCase(),
      kind: "function",
      filePath: `${id}.ts`,
      line: 5,
      parentId: null,
    }));
    const projectGraph: ProjectGraph = {
      nodes,
      edges: [
        { id: "1", sourceId: "entry", targetId: "selected", targetReference: "selected", kind: "call", state: "valid" },
        { id: "2", sourceId: "selected", targetId: "target", targetReference: "target", kind: "call", state: "cyclic" },
        { id: "3", sourceId: "selected", targetId: null, targetReference: "./missing.js", kind: "import", state: "broken" },
      ],
      cycles: [],
    };
    const graphView = { highlightElements: vi.fn(), resetHighlight: vi.fn() };
    const detailsPanel = { showElementDetails: vi.fn(), hide: vi.fn() };
    const selectionManager = new ElementSelectionManager(projectGraph, graphView, detailsPanel);

    selectionManager.selectElement("selected");

    expect(graphView.highlightElements).toHaveBeenCalledWith("selected", ["entry", "target"]);
    expect(detailsPanel.showElementDetails).toHaveBeenCalledWith(
      "SELECTED", "function", "selected.ts", 5,
      [{ elementName: "ENTRY", kind: "call", state: "valid" }],
      [
        { elementName: "TARGET", kind: "call", state: "cyclic" },
        { elementName: "./missing.js", kind: "import", state: "broken" },
      ],
    );

    selectionManager.clearSelection();

    expect(graphView.resetHighlight).toHaveBeenCalledOnce();
    expect(detailsPanel.hide).toHaveBeenCalledOnce();
  });
});
