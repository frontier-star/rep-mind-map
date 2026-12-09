import type { GraphEdge, IGraphBuilder, ParseResult, ProjectGraph } from "../shared/index.js";
import { markCycles } from "./markCycles.js";

export class GraphBuilder implements IGraphBuilder {
  constructor() {}

  buildGraph(parseResult: ParseResult): ProjectGraph {
    const nodes = [...parseResult.elements];
    const elementIds = new Set(nodes.map((element) => element.id));
    const edges = parseResult.dependencies.map<GraphEdge>((dependency, dependencyIndex) => {
      const targetExists = elementIds.has(dependency.targetReference);

      return {
        id: `dependency-${dependencyIndex + 1}`,
        sourceId: dependency.sourceId,
        targetId: targetExists ? dependency.targetReference : null,
        targetReference: dependency.targetReference,
        kind: dependency.kind,
        state: targetExists ? "valid" : "broken",
      };
    });
    const cycles = markCycles(edges);

    return { nodes, edges, cycles };
  }
}
