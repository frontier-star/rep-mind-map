import { z } from "zod";
import type { Investigation, ProjectGraph } from "../shared/index.js";

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const changeSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  steps: z.array(z.object({
    id: key.describe("Stable step ID for subsequent updates"),
    nodeId: key.describe("Existing ID returned by search_nodes"),
    title: z.string().trim().min(1).max(120),
    line: z.number().int().positive().max(10000000).optional(),
    note: z.string().max(400).optional(),
  })).max(150),
  links: z.array(z.object({ from: key, to: key })).max(400),
});

export function changeInvestigation(graph: ProjectGraph, body: unknown, previous?: Investigation): Investigation {
  const change = changeSchema.parse(body);
  const known = new Set(graph.nodes.map((node) => node.id));
  const steps = new Map(previous?.steps.map((step) => [step.id, step]));
  for (const step of change.steps) {
    if (!known.has(step.nodeId)) throw new Error("Узел проекта не найден: " + step.nodeId);
    steps.set(step.id, step);
  }
  const links = new Map<string, Investigation["links"][number]>();
  for (const link of [...previous?.links ?? [], ...change.links]) {
    if (!steps.has(link.from) || !steps.has(link.to)) throw new Error("Связь указывает на неизвестный шаг");
    links.set(link.from + ":" + link.to, link);
  }
  if (!steps.size || steps.size > 150 || links.size > 400) throw new Error("Допустимо 1–150 шагов и до 400 связей");
  return { title: change.title ?? previous?.title ?? "Исследование", steps: [...steps.values()], links: [...links.values()] };
}
