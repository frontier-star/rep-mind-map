import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { IPageGenerator, ProjectGraph } from "../shared/index.js";

export class HtmlPageGenerator implements IPageGenerator {
  private readonly rendererScript: string;

  constructor(rendererScript: string) {
    this.rendererScript = rendererScript;
  }

  generatePage(projectGraph: ProjectGraph, outputPath: string): string {
    const pagePath = resolve(outputPath);
    mkdirSync(dirname(pagePath), { recursive: true });
    writeFileSync(pagePath, this.render(projectGraph), "utf8");
    return pagePath;
  }

  render(projectGraph: ProjectGraph): string {
    const readAsset = (file: string) => readFileSync(new URL("./assets/" + file, import.meta.url));
    const styles = readFileSync(new URL("./GraphPage.module.css", import.meta.url), "utf8")
      .replace("assets/header_icon.svg", "data:image/svg+xml;base64," + readAsset("header_icon.svg").toString("base64"))
      .replace("assets/decoLineGorizont_icon.svg", "data:image/svg+xml;base64," + readAsset("decoLineGorizont_icon.svg").toString("base64"))
      .replace("assets/InterVariable.woff2", "data:font/woff2;base64," + readAsset("InterVariable.woff2").toString("base64"));
    const fontLicense = readAsset("Inter-LICENSE.txt").toString("utf8");
    const graphJson = JSON.stringify(projectGraph).replace(/</g, "\\u003c");
    const files = projectGraph.nodes.filter((node) => node.kind === "module").length;
    const calls = projectGraph.edges.filter((edge) => edge.kind === "call").length;
    const broken = projectGraph.edges.filter((edge) => edge.state === "broken").length;
    return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Карта проекта · rep-mind-map</title>
  <!-- ${fontLicense} -->
  <style>${styles}</style>
</head>
<body class="graphPage">
  <header>
    <button id="menu" title="Показать или скрыть проводник" aria-label="Проводник"></button>
    <strong>rep-mind-map</strong>
    <span>Файлы <b>${files}</b></span><span>Символы <b>${projectGraph.nodes.length - files}</b></span>
    <span>Вызовы <b>${calls}</b></span>
    <button id="issues" aria-pressed="false">Циклы · ${projectGraph.cycles.length} &nbsp;  Обрывы · ${broken}</button>
  </header>
  <aside>
    <h2>Проводник</h2>
    <input id="search" type="search" placeholder="Файл, класс или функция…" aria-label="Поиск">
    <select id="filter" aria-label="Тип элемента">
      <option value="">Все элементы</option><option value="module">Файлы</option>
      <option value="class">Классы</option><option value="function">Функции</option>
      <option value="method">Методы</option>
    </select>
    <div id="tree"></div>
    <section class="elementDetailsPanel" hidden></section>
  </aside>
  <main>
    <nav><button id="overview">Обзор</button><button id="study" hidden>Исследование</button><div id="trail"></div></nav>
    <section id="canvas" class="graphView" tabindex="0" aria-label="Карта зависимостей">
      <div id="world"><svg id="links" aria-hidden="true">
        <defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="#b4becc"/>
        </marker></defs>
      </svg><div id="cards"></div></div>
    </section>
    <footer><span id="summary"></span>
      <button id="minus" aria-label="Отдалить">−</button><output id="scale"></output>
      <button id="plus" aria-label="Приблизить">+</button><button id="fit">Вписать</button>
    </footer>
  </main>
  <script id="projectGraph" type="application/json">${graphJson}</script>
  <script type="module">${this.rendererScript.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>`;
  }
}
