import { describe, expect, it } from "vitest";
import type { CodeElement, Dependency, ParseResult } from "../shared/index.js";
import { GraphBuilder } from "./index.js";

function buildGraph(dependencyPairs: [string, string][]) {
  const elements = ["start", "left", "right", "end"].map<CodeElement>((name) => ({
    id: name,
    name,
    kind: "module",
    filePath: `${name}.ts`,
    line: 1,
    parentId: null,
  }));
  const dependencies = dependencyPairs.map<Dependency>(([sourceId, targetReference]) => ({
    sourceId,
    targetReference,
    kind: "import",
  }));
  const parseResult: ParseResult = { elements, dependencies, parseErrors: [] };

  return new GraphBuilder().buildGraph(parseResult);
}

describe("GraphBuilder", () => {
  it("помечает все рёбра циклической группы и отдельную петлю", () => {
    const graph = buildGraph([
      ["start", "left"], ["left", "right"], ["right", "start"],
      ["start", "right"], ["right", "end"], ["end", "end"], ["end", "missing"],
    ]);

    expect(graph.edges.map((edge) => edge.state)).toEqual([
      "cyclic", "cyclic", "cyclic", "cyclic", "valid", "cyclic", "broken",
    ]);
    expect(graph.cycles.map((cycle) => cycle.edgeIds)).toEqual([
      ["dependency-1", "dependency-2", "dependency-3", "dependency-4"], ["dependency-6"],
    ]);
  });

  it("сохраняет сходящиеся однонаправленные ветви корректными", () => {
    const graph = buildGraph([
      ["start", "left"], ["start", "right"], ["left", "right"], ["left", "end"], ["right", "end"],
    ]);

    expect(graph.cycles).toEqual([]);
    expect(graph.edges.every((edge) => edge.state === "valid")).toBe(true);
  });
});
