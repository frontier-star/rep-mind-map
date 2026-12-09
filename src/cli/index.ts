#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GraphBuilder } from "../graph/index.js";
import { HtmlPageGenerator } from "../html/index.js";
import { ProjectParser } from "../parser/index.js";
import { BrowserLauncher } from "./BrowserLauncher.js";
import { ConsoleView } from "./ConsoleView.js";
import { GraphBuildManager } from "./GraphBuildManager.js";

function run(argumentsList: string[]): void {
  const usage = "Использование: rep-mind-map <путь к папке проекта>";
  const projectDirectory = argumentsList[0];
  if (argumentsList.length > 1 || !projectDirectory) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  if (projectDirectory === "--help" || projectDirectory === "-h") {
    console.log(usage);
    return;
  }

  const projectPath = resolve(projectDirectory);
  if (statSync(projectPath, { throwIfNoEntry: false })?.isDirectory() !== true) {
    console.error(`Папка проекта не найдена: ${projectPath}`);
    process.exitCode = 1;
    return;
  }

  const outputPath = join(tmpdir(), `rep-mind-map-${randomUUID()}`, "index.html");
  const rendererScript = readFileSync(new URL("../browser/renderer/index.js", import.meta.url), "utf8");
  const graphBuildManager = new GraphBuildManager(
    new ProjectParser(),
    new GraphBuilder(),
    new HtmlPageGenerator(rendererScript),
    new BrowserLauncher(),
    new ConsoleView(),
    outputPath,
  );
  graphBuildManager.buildProjectGraph(projectPath);
}

try {
  run(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Не удалось построить граф: ${message}`);
  process.exitCode = 1;
}
