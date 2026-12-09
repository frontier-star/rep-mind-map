import { readdirSync } from "node:fs";
import { basename, extname, join, posix, relative, sep } from "node:path";
import ts from "typescript";
import type { CodeElement, Dependency, IProjectParser, ParseError, ParseResult } from "../shared/index.js";

function resolveImport(filePath: string, reference: string, projectFiles: Set<string>): string {
  const target = posix.join(posix.dirname(filePath), reference);
  const candidates = [target, `${target}.ts`, `${target}.js`, `${target}/index.ts`, `${target}/index.js`];
  if (target.endsWith(".js")) candidates.push(`${target.slice(0, -3)}.ts`);
  return candidates.find((candidate) => projectFiles.has(candidate)) ?? reference;
}

export class ProjectParser implements IProjectParser {
  constructor() {}

  parseProject(projectPath: string): ParseResult {
    const parseErrors: ParseError[] = [];
    const filePaths = this.findProjectFiles(projectPath, parseErrors);
    const projectFiles = new Set(filePaths);
    const program = ts.createProgram(filePaths.map((filePath) => join(projectPath, filePath)), {
      allowJs: true,
      noEmit: true,
      noLib: true,
      noResolve: true,
      types: [],
    });
    const elements: CodeElement[] = [];
    const dependencies: Dependency[] = [];
    for (const filePath of filePaths) {
      const sourceFile = program.getSourceFile(join(projectPath, filePath));
      if (!sourceFile) {
        parseErrors.push({ filePath, line: 1, message: "Не удалось прочитать файл." });
        continue;
      }

      const [diagnostic] = program.getSyntacticDiagnostics(sourceFile);
      if (diagnostic) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
        const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
        parseErrors.push({ filePath, line: line + 1, message });
        continue;
      }

      elements.push({ id: filePath, name: basename(filePath), kind: "module", filePath, line: 1, parentId: null });
      for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
        const specifier = statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier)) continue;
        // Внешние пакеты не входят в граф локального проекта.
        if (!specifier.text.startsWith("./") && !specifier.text.startsWith("../")) continue;
        dependencies.push({
          sourceId: filePath,
          targetReference: resolveImport(filePath, specifier.text, projectFiles),
          kind: "import",
        });
      }
    }

    return { fileCount: filePaths.length, elements, dependencies, parseErrors };
  }

  private findProjectFiles(projectPath: string, parseErrors: ParseError[]): string[] {
    const filePaths: string[] = [];
    const directories = [projectPath];

    while (directories.length > 0) {
      const directory = directories.pop();
      if (directory === undefined) break;

      try {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const entryPath = join(directory, entry.name);
          if (entry.isDirectory() && entry.name !== "node_modules" && entry.name !== ".git") {
            directories.push(entryPath);
          } else if (entry.isFile() && [".js", ".ts"].includes(extname(entry.name).toLowerCase())) {
            filePaths.push(relative(projectPath, entryPath).split(sep).join("/"));
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        parseErrors.push({ filePath: relative(projectPath, directory) || ".", line: 1, message });
      }
    }

    return filePaths.sort();
  }
}
