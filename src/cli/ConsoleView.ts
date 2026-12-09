import type { IConsoleView, ParseError } from "../shared/index.js";

export class ConsoleView implements IConsoleView {
  constructor() {}

  start(projectPath: string): void {
    console.log(`Папка проекта: ${projectPath}`);
  }

  showFilesFound(fileCount: number): void {
    console.log(`Найдено файлов: ${fileCount}`);
  }

  showNoSourceFiles(): void {
    console.error("Файлы .js и .ts в папке проекта не найдены.");
    process.exitCode = 1;
  }

  showParseErrors(parseErrors: ParseError[]): void {
    for (const parseError of parseErrors) {
      console.warn(`${parseError.filePath}:${parseError.line} — ${parseError.message}`);
    }
  }

  showNoFilesParsed(): void {
    console.error("Не удалось разобрать ни один исходный файл.");
    process.exitCode = 1;
  }

  showAnalysisSummary(
    elementCount: number,
    dependencyCount: number,
    cycleCount: number,
    parseErrorCount: number,
  ): void {
    console.log(
      `Элементов: ${elementCount}. Связей: ${dependencyCount}. ` +
      `Циклических групп: ${cycleCount}. Ошибок разбора: ${parseErrorCount}.`,
    );
  }

  showPageSaved(pagePath: string): void {
    console.log(`Страница сохранена: ${pagePath}`);
  }

  showBrowserStatus(opened: boolean): void {
    if (opened) {
      console.log("Команда открытия страницы передана браузеру.");
    } else {
      console.warn("Не удалось открыть браузер автоматически. Откройте сохранённый HTML вручную.");
    }
  }
}
