import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { changeSchema } from "../api/investigation.js";
import type { Investigation, ProjectGraph } from "../shared/index.js";

const server = new McpServer({
  name: "rep-mind-map", version: "0.1.0",
}, {
  instructions: [
    "For code exploration maps use analyze_project once, search_nodes and inspect_node, then publish_investigation. Reuse graphId for the same project.",
    "Replace the investigation with only the steps needed to answer the current question. Append only when the user explicitly asks to extend the existing map.",
    "Assume the reader is new to the project. Start from the project overview. For broad questions, filter the existing file graph and identify the entry file and its trigger before exploring functions. Verify the entry point in the launch configuration or source. Import arrows show dependencies, not execution order.",
    "Verify claims against workspace sources. Before publishing, try to answer the original question using only the visible cards and links. Fill any gaps, explain unfamiliar terms and remove detours.",
    "Share the returned viewUrl.",
  ].join(" "),
});
const base = "http://127.0.0.1:43127";
const graphId = z.string().regex(/^[0-9]+$/);
const apiPath = fileURLToPath(new URL("../api/index.js", import.meta.url));

async function status(): Promise<{ service: string; graphs: string[] }> {
  const response = await fetch(base + "/status", { redirect: "error", signal: AbortSignal.timeout(2500) });
  const result = z.object({ service: z.string(), graphs: z.array(z.string()) }).parse(await response.json());
  if (result.service !== "rep-mind-map") throw new Error("Порт 43127 занят другим приложением");
  return result;
}

// Общий процесс сохраняет карту между обращениями и сеансами Codex.
async function ensureApi(): Promise<void> {
  try {
    await status();
    return;
  } catch (error) {
    if (!(error instanceof TypeError && (error.cause as NodeJS.ErrnoException)?.code === "ECONNREFUSED")) throw error;
  }
  const child = spawn(process.execPath, [apiPath, "43127"], { detached: true, windowsHide: true, stdio: "ignore" });
  child.unref();
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (await status().catch(() => undefined)) return;
  }
  throw new Error("Не удалось запустить npm run live");
}

async function request<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  await ensureApi();
  const response = await fetch(base + "/graphs" + path, {
    method, redirect: "error", headers: { "Content-Type": "application/json" },
    body: data === undefined ? null : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(z.object({ message: z.string() }).parse(result).message);
  return result as T;
}

function reply(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

function viewUrl(id: string): string {
  return base + "/graphs/" + id + "/view";
}

server.registerTool("analyze_project", {
  description: "Analyze a local JS/TS folder. Return graphId and the live browser URL.",
  inputSchema: { projectPath: z.string().refine(isAbsolute, "Use an absolute project path") },
}, async ({ projectPath }) => {
  const result = await request<{ graphId: string }>("", "POST", { projectPath });
  return reply({ ...result, viewUrl: viewUrl(result.graphId) });
});

server.registerTool("search_nodes", {
  description: "Find project files, classes, functions or methods by name or path. Empty query lists nodes.",
  inputSchema: { graphId, query: z.string(), offset: z.number().int().nonnegative().default(0) },
}, async ({ graphId, query, offset }) => {
  const graph = await request<ProjectGraph>("/" + graphId);
  const matches = graph.nodes.filter((node) => (node.filePath + " " + node.name).toLowerCase().includes(query.toLowerCase()));
  return reply({ total: matches.length, nodes: matches.slice(offset, offset + 80) });
});

server.registerTool("inspect_node", {
  description: "Get a symbol, its children and direct incoming and outgoing dependencies.",
  inputSchema: { graphId, nodeId: z.string().regex(/^n[0-9]+$/) },
}, async ({ graphId, nodeId }) => {
  const graph = await request<ProjectGraph>("/" + graphId);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (!nodes.has(nodeId)) throw new Error("Узел не найден");
  const edges = graph.edges.filter((edge) => edge.sourceId === nodeId || edge.targetId === nodeId);
  return reply({ node: nodes.get(nodeId), children: graph.nodes.filter((node) => node.parentId === nodeId),
    edges: edges.map((edge) => ({ ...edge, neighbor: nodes.get(edge.sourceId === nodeId ? edge.targetId ?? "" : edge.sourceId) })) });
});

server.registerTool("get_investigation", {
  description: "Read a live map before extending it. Without graphId list open graph IDs and URLs.",
  inputSchema: { graphId: graphId.optional() },
}, async ({ graphId }) => {
  await ensureApi();
  if (!graphId) return reply((await status()).graphs.map((id) => ({ graphId: id, viewUrl: viewUrl(id) })));
  return reply(await request("/" + graphId + "/investigation"));
});

server.registerTool("publish_investigation", {
  description: [
    "Select only relevant existing nodes. Preserve the source graph without imposing an execution or reading order. Use the original node name as title.",
    "Write concise, unnumbered notes in the user's language. Mark the entry point and the answer explicitly in the relevant notes. Include verified source lines.",
    "Keep the overview at file level. Use a short note only where it helps answer the question. Explain unfamiliar terms in context and use one concrete example when useful. Drill into methods only when needed.",
    "Make the starting file easy to find in the map title. Check that the selected files and notes explain the result without requiring the reader to guess where to start.",
    "All original edges between selected nodes are shown automatically. Send links: [] by default. Never invent edges to connect components or suggest a sequence. Only if the user explicitly requests extra explanatory links, use step IDs for missing connections, keep them strictly below 30% of displayed links and never reverse calls.",
    "Default to replace. Use append only on explicit request to extend the existing investigation. Return viewUrl to the user.",
  ].join(" "),
  inputSchema: { graphId, mode: z.enum(["replace", "append"]).default("replace"), ...changeSchema.shape },
}, async ({ graphId, mode, ...change }) => {
  const result = await request<Investigation>("/" + graphId + "/investigation", mode === "append" ? "PATCH" : "PUT", change);
  return reply({ viewUrl: viewUrl(graphId), title: result.title, steps: result.steps.length, links: result.links.length });
});

await server.connect(new StdioServerTransport());
