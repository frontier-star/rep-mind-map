import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ProjectParser } from "./index.js";

describe("ProjectParser", () => {
  const fixturePath = fileURLToPath(new URL("../../test/fixtures/basic", import.meta.url));

  it("находит JavaScript и TypeScript во вложенной папке", () => {
    const result = new ProjectParser().parseProject(fixturePath);

    expect(result.fileCount).toBe(2);
    expect(result.elements.map((element) => element.filePath)).toEqual(["src/helper.js", "src/main.ts"]);
    expect(result.elements.map((element) => element.kind)).toEqual(["module", "module"]);
    expect(result.dependencies).toEqual([
      { sourceId: "src/main.ts", targetReference: "src/helper.js", kind: "import" },
    ]);
    expect(result.parseErrors).toEqual([]);
  });

  it("возвращает ошибку чтения отсутствующей папки в результате", () => {
    const result = new ProjectParser().parseProject(`${fixturePath}-missing`);

    expect(result.fileCount).toBe(0);
    expect(result.parseErrors).toHaveLength(1);
  });
});
