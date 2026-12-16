import type { GraphNode } from "../shared/index.js";

export const elementKinds = { module: "Модуль", class: "Класс", function: "Функция", method: "Метод" };

export function nameOf(node: GraphNode): string {
  return node.kind === "module" ? node.filePath : node.name;
}

export function nodeButton(node: GraphNode): HTMLButtonElement {
  const button = document.createElement("button");
  button.dataset.kind = node.kind;
  button.dataset.id = node.id;
  button.textContent = nameOf(node);
  button.title = elementKinds[node.kind] + " · " + node.filePath + ":" + node.line;
  return button;
}

export function cardElement(label: string, button: HTMLButtonElement, detail: string, note?: string): HTMLElement {
  const card = document.createElement("div");
  card.className = "graphPage__card";
  const heading = document.createElement("small");
  heading.textContent = label;
  const source = document.createElement("span");
  source.textContent = detail;
  card.append(heading, button, source);
  if (note) {
    const description = document.createElement("p");
    description.textContent = note;
    card.append(description);
  }
  return card;
}

export function showTree(
  files: GraphNode[],
  children: Map<string, GraphNode[]>,
  selected: GraphNode | undefined,
  issues: Set<string>,
): void {
  const tree = document.getElementById("tree")!;
  const query = document.querySelector<HTMLInputElement>("#search")!.value.trim().toLowerCase();
  const kind = document.querySelector<HTMLSelectElement>("#filter")!.value;
  const problems = document.getElementById("issues")!.getAttribute("aria-pressed") === "true";

  function addNode(parent: HTMLElement, node: GraphNode, path: string): void {
    const name = path + nameOf(node);
    const items = children.get(node.id) ?? [];
    const button = nodeButton(node);
    if (node === selected) button.setAttribute("aria-current", "true");
    if (query || kind || problems) {
      if ((!kind || kind === node.kind) && (!problems || issues.has(node.id)) && name.toLowerCase().includes(query)) {
        const source = document.createElement("small");
        source.textContent = node.filePath + ":" + node.line;
        tree.append(button, source);
      }
      for (const child of items) addNode(tree, child, name + ".");
      return;
    }
    if (!items.length) {
      parent.append(button);
      return;
    }
    const group = document.createElement("details");
    const title = document.createElement("summary");
    title.append(button);
    group.append(title);
    for (const child of items) addNode(group, child, name + ".");
    group.open = !!group.querySelector("[aria-current]");
    parent.append(group);
  }

  tree.replaceChildren();
  for (const file of files) addNode(tree, file, "");
  if (!tree.childElementCount) tree.textContent = "Нет совпадений";
}
