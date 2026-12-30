import { readdirSync } from "node:fs";
import { basename, extname, join, posix, relative, resolve, sep } from "node:path";
import ts from "typescript";
import type { CodeElement, Dependency, IProjectParser, ParseError, ParseResult } from "../shared/index.js";

function resolveImport(filePath: string, reference: string, projectFiles: Set<string>): string {
  const target = posix.join(posix.dirname(filePath), reference);
  const candidates = [target];
  for (const extension of [".ts", ".tsx", ".js", ".jsx"]) {
    candidates.push(target + extension, target + "/index" + extension);
    if (/\.jsx?$/.test(target)) candidates.push(target.replace(/\.jsx?$/, extension));
  }
  return candidates.find((candidate) => projectFiles.has(candidate)) ?? reference;
}

function getElementName(node: ts.Node): string | undefined {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
    return node.name?.getText() ?? "default";
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) {
      return parent.name.getText();
    }
    return node.name?.getText();
  }
}

export class ProjectParser implements IProjectParser {
  constructor() {}

  parseProject(projectPath: string): ParseResult {
    projectPath = resolve(projectPath);
    const parseErrors: ParseError[] = [];
    const filePaths = this.findProjectFiles(projectPath, parseErrors);
    const projectFiles = new Set(filePaths);
    const options: ts.CompilerOptions = {
      allowJs: true,
      noEmit: true,
      noLib: true,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
      types: [],
    };
    const host = ts.createCompilerHost(options);
    const paths = filePaths.map((filePath) => join(projectPath, filePath));
    const allowed = new Set(paths.map((path) => host.getCanonicalFileName(path.replaceAll("\\", "/"))));
    host.fileExists = (path) => allowed.has(host.getCanonicalFileName(path.replaceAll("\\", "/")));
    host.readFile = (path) => host.fileExists(path) ? ts.sys.readFile(path) : undefined;
    const program = ts.createProgram(paths, options, host);
    // Связываем узлы AST до обхода: имена стрелочных функций берём из родительских объявлений.
    const checker = program.getTypeChecker();
    const declarations = new Map<ts.Node, string>();
    const calls = new Map<ts.CallExpression | ts.NewExpression, string>();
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
      this.collectElements(sourceFile, filePath, elements, declarations, calls);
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

    this.resolveAmdImports(projectPath, calls, projectFiles, dependencies);
    this.resolveCalls(checker, calls, declarations, dependencies);
    return { fileCount: filePaths.length, elements, dependencies, parseErrors };
  }

  private collectElements(
    file: ts.SourceFile,
    filePath: string,
    elements: CodeElement[],
    declarations: Map<ts.Node, string>,
    calls: Map<ts.CallExpression | ts.NewExpression, string>,
  ): void {
    const visit = (node: ts.Node, parentId: string): void => {
      const name = getElementName(node);
      if (name && (!ts.isFunctionLike(node) || ("body" in node && node.body))) {
        const position = node.getStart(file);
        const id = filePath + "#" + position;
        const line = file.getLineAndCharacterOfPosition(position).line + 1;
        const method = ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
          || ts.isPropertyDeclaration(node.parent);
        const kind = ts.isClassLike(node) ? "class" : method ? "method" : "function";
        elements.push({ id, name, kind, filePath, line, parentId });
        declarations.set(node, id);
        parentId = id;
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) calls.set(node, parentId);
      ts.forEachChild(node, (child) => visit(child, parentId));
    };
    visit(file, filePath);
  }

  // Второй проход нужен для ссылок на объявления в ещё не просмотренных файлах.
  private resolveCalls(
    checker: ts.TypeChecker,
    calls: Map<ts.CallExpression | ts.NewExpression, string>,
    declarations: Map<ts.Node, string>,
    dependencies: Dependency[],
  ): void {
    const seen = new Set<string>();
    for (const [call, sourceId] of calls) {
      const signature = checker.getResolvedSignature(call);
      const declaration = signature?.declaration;
      const symbol = checker.getSymbolAtLocation(call.expression);
      const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const implementation = target?.valueDeclaration;
      const targetReference = (declaration && declarations.get(declaration))
        ?? (implementation && declarations.get(implementation));
      if (!targetReference) continue;
      const key = JSON.stringify([sourceId, targetReference]);
      if (seen.has(key)) continue;
      seen.add(key);
      dependencies.push({ sourceId, targetReference, kind: "call" });
    }
  }

  private resolveAmdImports(
    projectPath: string,
    calls: Map<ts.CallExpression | ts.NewExpression, string>,
    projectFiles: Set<string>,
    dependencies: Dependency[],
  ): void {
    const namedModules = new Map<string, Set<string>>();
    const anonymousModules = new Set<string>();
    const imports: { filePath: string; moduleName: string | undefined; references: ts.NodeArray<ts.Expression> }[] = [];
    for (const [call] of calls) {
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== "define") continue;
      const [first, second] = call.arguments;
      if (!first) continue;
      const filePath = relative(projectPath, call.getSourceFile().fileName).split(sep).join("/");
      const moduleName = ts.isStringLiteral(first) ? first.text : undefined;
      if (moduleName !== undefined) {
        const files = namedModules.get(moduleName) ?? new Set<string>();
        files.add(filePath);
        namedModules.set(moduleName, files);
      } else {
        anonymousModules.add(filePath);
      }
      const list = moduleName === undefined ? first : second;
      if (list && ts.isArrayLiteralExpression(list)) imports.push({ filePath, moduleName, references: list.elements });
    }

    const seen = new Set(dependencies.filter(({ kind }) => kind === "import")
      .map(({ sourceId, targetReference }) => JSON.stringify([sourceId, targetReference])));
    for (const { filePath, moduleName, references } of imports) {
      for (const reference of references) {
        if (!ts.isStringLiteral(reference) || ["require", "exports", "module"].includes(reference.text)) continue;
        const id = reference.text;
        const isRelative = id.startsWith("./") || id.startsWith("../");
        const logicalId = isRelative && moduleName ? posix.normalize(posix.join(posix.dirname(moduleName), id)) : id;
        const named = namedModules.get(logicalId);
        let targetReference: string | undefined;
        if (named) {
          if (named.size === 1) targetReference = named.values().next().value;
        } else if (isRelative) {
          targetReference = resolveImport(filePath, id, projectFiles);
        } else {
          // Сопоставляем анонимный AMD-модуль с путём, только если совпадение единственное.
          const matches = [...anonymousModules].filter((path) => {
            const withoutExtension = path.slice(0, -extname(path).length);
            return withoutExtension === id || withoutExtension.endsWith("/" + id);
          });
          if (matches.length === 1) targetReference = matches[0];
        }
        if (!targetReference || targetReference === filePath) continue;
        const key = JSON.stringify([filePath, targetReference]);
        if (seen.has(key)) continue;
        seen.add(key);
        dependencies.push({ sourceId: filePath, targetReference, kind: "import" });
      }
    }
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
          if (entry.isDirectory() && !["node_modules", ".git", "dist", "coverage"].includes(entry.name)) {
            directories.push(entryPath);
          } else if (entry.isFile() && [".js", ".ts", ".jsx", ".tsx"].includes(extname(entry.name).toLowerCase())) {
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
