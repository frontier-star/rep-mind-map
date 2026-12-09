import type {
  IBrowserLauncher,
  IConsoleView,
  IGraphBuilder,
  IGraphBuildManager,
  IPageGenerator,
  IProjectParser,
} from "../shared/index.js";

export class GraphBuildManager implements IGraphBuildManager {
  private projectParser: IProjectParser;
  private graphBuilder: IGraphBuilder;
  private pageGenerator: IPageGenerator;
  private browserLauncher: IBrowserLauncher;
  private consoleView: IConsoleView;
  private outputPath: string;

  constructor(
    projectParser: IProjectParser,
    graphBuilder: IGraphBuilder,
    pageGenerator: IPageGenerator,
    browserLauncher: IBrowserLauncher,
    consoleView: IConsoleView,
    outputPath: string,
  ) {
    this.projectParser = projectParser;
    this.graphBuilder = graphBuilder;
    this.pageGenerator = pageGenerator;
    this.browserLauncher = browserLauncher;
    this.consoleView = consoleView;
    this.outputPath = outputPath;
  }

  buildProjectGraph(projectPath: string): void {
    this.consoleView.start(projectPath);
    const parseResult = this.projectParser.parseProject(projectPath);
    const analyzedPaths = new Set(parseResult.elements.map((element) => element.filePath));
    for (const parseError of parseResult.parseErrors) {
      analyzedPaths.add(parseError.filePath);
    }
    const fileCount = parseResult.fileCount ?? analyzedPaths.size;
    this.consoleView.showFilesFound(fileCount);
    if (fileCount === 0) {
      this.consoleView.showParseErrors(parseResult.parseErrors);
      this.consoleView.showNoSourceFiles();
      return;
    }

    if (parseResult.elements.length === 0) {
      this.consoleView.showParseErrors(parseResult.parseErrors);
      this.consoleView.showNoFilesParsed();
      return;
    }

    const projectGraph = this.graphBuilder.buildGraph(parseResult);
    this.consoleView.showAnalysisSummary(
      projectGraph.nodes.length,
      projectGraph.edges.length,
      projectGraph.cycles.length,
      parseResult.parseErrors.length,
    );
    this.consoleView.showParseErrors(parseResult.parseErrors);

    const pagePath = this.pageGenerator.generatePage(projectGraph, this.outputPath);
    this.consoleView.showPageSaved(pagePath);
    this.consoleView.showBrowserStatus(this.browserLauncher.openInBrowser(pagePath));
  }
}
