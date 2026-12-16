import { moveLinks } from "./layout.js";

export function bindViewport(canvas: HTMLElement, cards: Map<string, HTMLElement>): () => void {
  const world = document.getElementById("world")!;
  const indicator = document.getElementById("scale")!;
  let scale = 1;
  let left = 0;
  let top = 0;

  function update(): void {
    world.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    indicator.textContent = Math.round(scale * 100) + "%";
  }

  function fit(): void {
    if (!cards.size) return;
    const elements = [...cards.values()];
    const minX = Math.min(...elements.map((card) => card.offsetLeft));
    const minY = Math.min(...elements.map((card) => card.offsetTop));
    const width = Math.max(...elements.map((card) => card.offsetLeft + card.offsetWidth)) - minX;
    const height = Math.max(...elements.map((card) => card.offsetTop + card.offsetHeight)) - minY;
    scale = Math.min(1.15, canvas.clientWidth / (width + 60), canvas.clientHeight / (height + 60));
    left = (canvas.clientWidth - width * scale) / 2 - minX * scale;
    top = (canvas.clientHeight - height * scale) / 2 - minY * scale;
    update();
  }

  function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2): void {
    const next = Math.max(0.02, Math.min(5, scale * factor));
    left = x - (x - left) * next / scale;
    top = y - (y - top) * next / scale;
    scale = next;
    update();
  }

  function stopDrag(): void {
    canvas.onpointermove = null;
    // После отпускания мыши браузер отправляет click. Перетаскивание не снимает выбор.
    setTimeout(() => { canvas.onclick = null; }, 0);
  }

  function startDrag(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest(".graphPage__card > details")) return;
    canvas.onclick = null;
    const card = event.target.closest<HTMLElement>(".graphPage__card");
    const startX = card?.offsetLeft ?? left;
    const startY = card?.offsetTop ?? top;

    function move(pointer: PointerEvent): void {
      if (pointer.pointerId !== event.pointerId || !pointer.buttons) return;
      const dx = pointer.clientX - event.clientX;
      const dy = pointer.clientY - event.clientY;
      if (!canvas.hasPointerCapture(pointer.pointerId)) {
        if (Math.hypot(dx, dy) < 4) return;
        canvas.setPointerCapture(pointer.pointerId);
        canvas.onclick = (click) => click.stopPropagation();
      }
      if (card) {
        card.style.left = startX + dx / scale + "px";
        card.style.top = startY + dy / scale + "px";
        moveLinks(card.dataset.id!, cards);
      } else {
        left = startX + dx;
        top = startY + dy;
        update();
      }
    }
    canvas.onpointermove = move;
  }

  canvas.onwheel = (event) => {
    const card = event.target instanceof Element && event.target.closest<HTMLElement>(".graphPage__card");
    if (card && card.scrollHeight > card.clientHeight && !event.ctrlKey) return;
    if (event.target instanceof Element && event.target.closest(".graphPage__card > details")) return;
    event.preventDefault();
    const bounds = canvas.getBoundingClientRect();
    zoom(Math.exp(-event.deltaY * 0.001), event.clientX - bounds.left, event.clientY - bounds.top);
  };
  canvas.onpointerdown = startDrag;
  canvas.onpointercancel = canvas.onpointerup = stopDrag;
  document.getElementById("plus")!.onclick = () => zoom(1.25);
  document.getElementById("minus")!.onclick = () => zoom(0.8);
  document.getElementById("fit")!.onclick = fit;
  new ResizeObserver(fit).observe(canvas);
  return fit;
}
