import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { GraphBuilder } from "../graph/index.js";
import { ProjectParser } from "../parser/index.js";
import { HtmlPageGenerator } from "../html/index.js";
import { changeInvestigation } from "./investigation.js";
import type { Investigation, ProjectGraph } from "../shared/index.js";

const port = Number(process.argv[2] ?? 3000);
const host = "127.0.0.1";
const localHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
const graphs = new Map<string, ProjectGraph>();
const investigations = new Map<string, Investigation>();
const clients = new Map<string, Set<ServerResponse>>();
const rendererPath = new URL("../browser/renderer/index.js", import.meta.url);
const projectParser = new ProjectParser();
const graphBuilder = new GraphBuilder();

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sendError(response: ServerResponse, status: number, code: string, message: string): void {
  sendJson(response, status, { code, message });
}

async function readJson(request: IncomingMessage, limit: number): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    request.resume();
    return;
  }

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > limit) {
      request.resume();
      return;
    }
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function readProjectPath(request: IncomingMessage): Promise<string | undefined> {
  const body = await readJson(request, 16_384);
  if (typeof body !== "object" || body === null || !("projectPath" in body)) return;
  if (typeof body.projectPath !== "string" || !body.projectPath.trim() || body.projectPath.includes("\0")) return;
  return resolve(body.projectPath);
}

function toApiGraph(projectGraph: ProjectGraph): ProjectGraph {
  // В CLI ID модуля содержит путь. Для API назначаем узлам ID без косых черт.
  const nodeIds = new Map(projectGraph.nodes.map((node, index) => [node.id, `n${index + 1}`]));
  const nodes = projectGraph.nodes.map((node) => ({
    ...node,
    id: nodeIds.get(node.id) ?? node.id,
    parentId: node.parentId === null ? null : nodeIds.get(node.parentId) ?? null,
  }));
  const edges = projectGraph.edges.map((edge) => ({
    ...edge,
    sourceId: nodeIds.get(edge.sourceId) ?? edge.sourceId,
    targetId: edge.targetId === null ? null : nodeIds.get(edge.targetId) ?? null,
  }));
  return { nodes, edges, cycles: projectGraph.cycles };
}

async function createGraph(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const projectPath = await readProjectPath(request).catch(() => undefined);
  if (!projectPath) {
    sendError(response, 400, "INVALID_REQUEST", "Передайте непустой projectPath в JSON.");
    return;
  }

  try {
    if (!statSync(projectPath, { throwIfNoEntry: false })?.isDirectory()) {
      sendError(response, 422, "PROJECT_NOT_FOUND", "Папка проекта не найдена или путь указывает на файл.");
      return;
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOTDIR") {
      sendError(response, 422, "PROJECT_NOT_FOUND", "Папка проекта не найдена или путь указывает на файл.");
    } else {
      sendError(response, 422, "PROJECT_NOT_READABLE", "Не удалось прочитать папку проекта.");
    }
    return;
  }

  const parseResult = projectParser.parseProject(projectPath);
  if (parseResult.parseErrors.some((error) => error.filePath === ".")) {
    sendError(response, 422, "PROJECT_NOT_READABLE", "Не удалось прочитать папку проекта.");
    return;
  }
  if (parseResult.fileCount === 0) {
    sendError(response, 422, "NO_SOURCE_FILES", "В папке нет файлов JavaScript или TypeScript.");
    return;
  }
  if (parseResult.elements.length === 0) {
    sendError(response, 422, "NO_FILES_PARSED", "Не удалось разобрать ни один исходный файл.");
    return;
  }

  const graph = toApiGraph(graphBuilder.buildGraph(parseResult));
  const graphId = String(graphs.size + 1);
  graphs.set(graphId, graph);
  response.setHeader("Location", `/graphs/${graphId}`);
  sendJson(response, 201, {
    graphId,
    summary: {
      fileCount: parseResult.fileCount,
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      cycleCount: graph.cycles.length,
    },
    warnings: parseResult.parseErrors.map((error) => ({ code: "FILE_PARSE_FAILED", ...error })),
  });
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const requestHost = request.headers.host ?? "";
  const origin = request.headers.origin;
  if (!localHosts.has(requestHost) || (origin !== undefined && origin !== `http://${requestHost}`)) {
    sendError(response, 400, "INVALID_REQUEST", "Используйте локальный адрес API.");
    return;
  }

  const path = request.url?.split("?")[0];
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method === "GET" && path === "/status") {
    sendJson(response, 200, { service: "rep-mind-map", graphs: [...graphs.keys()] });
    return;
  }
  const live = path?.match(/^\/graphs\/(\d+)\/(view|events|investigation)$/);
  if (live?.[1]) {
    const id = live[1];
    const graph = graphs.get(id);
    if (!graph) return sendError(response, 404, "GRAPH_NOT_FOUND", "Граф не найден");
    const resource = live[2];
    if (resource === "view" && request.method === "GET") {
      const pages = new HtmlPageGenerator(readFileSync(rendererPath, "utf8"));
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(pages.render(graph));
      return;
    }
    const subscribers = clients.get(id) ?? new Set<ServerResponse>();
    if (resource === "events" && request.method === "GET") {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Connection": "keep-alive" });
      subscribers.add(response);
      clients.set(id, subscribers);
      response.on("close", () => subscribers.delete(response));
      response.write("data: " + JSON.stringify(investigations.get(id) ?? null) + "\n\n");
      return;
    }
    if (resource === "investigation") {
      if (request.method === "GET") return sendJson(response, 200, investigations.get(id) ?? null);
      if (request.method === "PUT" || request.method === "PATCH") {
        const body = await readJson(request, 524288).catch(() => undefined);
        try {
          const previous = request.method === "PATCH" ? investigations.get(id) : undefined;
          const next = changeInvestigation(graph, body, previous);
          investigations.set(id, next);
          for (const client of subscribers) client.write("data: " + JSON.stringify(next) + "\n\n");
          return sendJson(response, 200, next);
        } catch (error) {
          return sendError(response, 400, "INVALID_MAP", error instanceof Error ? error.message : "Ошибка карты");
        }
      }
    }
    return sendError(response, 405, "METHOD_NOT_ALLOWED", "Недоступный метод");
  }
  if (request.method === "POST" && path === "/graphs") {
    await createGraph(request, response);
    return;
  }

  const route = path?.match(/^\/graphs\/([\w-]+)(?:\/nodes\/([\w-]+)(\/edges)?)?$/);
  const graphId = route?.[1];
  if (request.method !== "GET" || graphId === undefined) {
    sendError(response, 404, "ROUTE_NOT_FOUND", "Операция API не найдена.");
    return;
  }
  const graph = graphs.get(graphId);
  if (!graph) {
    sendError(response, 404, "GRAPH_NOT_FOUND", "Граф не найден. Постройте его заново.");
    return;
  }
  const nodeId = route?.[2];
  if (!nodeId) {
    sendJson(response, 200, graph);
    return;
  }
  const node = graph.nodes.find((item) => item.id === nodeId);
  if (!node) {
    sendError(response, 404, "NODE_NOT_FOUND", "Узел не найден в выбранном графе.");
    return;
  }
  if (!route?.[3]) {
    sendJson(response, 200, node);
    return;
  }
  sendJson(response, 200, {
    incoming: graph.edges.filter((edge) => edge.targetId === nodeId),
    outgoing: graph.edges.filter((edge) => edge.sourceId === nodeId),
  });
}

createServer((request, response) => {
  void handleRequest(request, response).catch((error: unknown) => {
    console.error(error);
    sendError(response, 500, "GRAPH_BUILD_FAILED", "Не удалось построить граф проекта.");
  });
}).listen(port, host, () => {
  console.log(`rep-mind-map API: http://${host}:${port}`);
});
