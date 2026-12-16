import type { CodeElementKind } from "../shared/index.js";
import type { ConnectionItem, IElementDetailsPanel } from "./ElementSelectionManager.js";
import { elementKinds } from "./elements.js";

const dependencyKinds = { import: "импорт", call: "вызов" };
const dependencyStates = { valid: "корректная", broken: "сломанная", cyclic: "циклическая" };

export class ElementDetailsPanel implements IElementDetailsPanel {
  private readonly panelElement: HTMLElement;
  private readonly connectionLimit: number;

  constructor(panelElement: HTMLElement) {
    this.panelElement = panelElement;
    this.connectionLimit = 20;
  }

  showElementDetails(
    elementName: string,
    elementKind: CodeElementKind,
    filePath: string,
    line: number,
    incoming: ConnectionItem[],
    outgoing: ConnectionItem[],
  ): void {
    const document = this.panelElement.ownerDocument;
    const title = document.createElement("h2");
    title.textContent = elementName;
    const location = document.createElement("p");
    location.textContent = `${elementKinds[elementKind]} · ${filePath}:${line}`;

    this.panelElement.replaceChildren(
      title,
      location,
      this.createConnectionList("Входящие связи", incoming),
      this.createConnectionList("Исходящие связи", outgoing),
    );
    this.panelElement.scrollTop = 0;
    this.panelElement.hidden = false;
  }

  hide(): void {
    this.panelElement.hidden = true;
  }

  private createConnectionList(title: string, connections: ConnectionItem[]): HTMLElement {
    const document = this.panelElement.ownerDocument;
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = `${title} (${connections.length})`;
    section.append(heading);

    if (connections.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "Нет связей";
      section.append(empty);
      return section;
    }

    const list = document.createElement("ul");
    for (const connection of connections.slice(0, this.connectionLimit)) {
      const item = document.createElement("li");
      item.textContent = `${connection.elementName} · ${dependencyKinds[connection.kind]} · ${dependencyStates[connection.state]}`;
      list.append(item);
    }
    section.append(list);
    if (connections.length > this.connectionLimit) {
      const remaining = document.createElement("p");
      remaining.textContent = `Показано ${this.connectionLimit} из ${connections.length}`;
      section.append(remaining);
    }
    return section;
  }
}
