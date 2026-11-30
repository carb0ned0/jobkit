// Drag to reorder: works with a mouse, a finger (pointer events) and the keyboard (focus an item, press
// Alt+↑ or Alt+↓, or use its ↑ ↓ buttons). Items glide to their new place (FLIP animation).
//   sortable(listEl, { item: "li", handle: ".grip", onChange: (ids) => {} })   items need data-id
export function order(list, item) { return [...list.querySelectorAll(`:scope > ${item}`)].map((el) => el.dataset.id); }

// Move one id up or down in an array (pure, for tests and buttons).
export function move(ids, id, dir) {
  const a = [...ids], i = a.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= a.length) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

function flip(list, item, change) {
  const els = [...list.querySelectorAll(`:scope > ${item}`)];
  const before = new Map(els.map((el) => [el, el.getBoundingClientRect().top]));
  change();
  for (const el of els) {
    const dy = before.get(el) - el.getBoundingClientRect().top;
    if (!dy || el.classList.contains("dragging")) continue;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" });
  }
}

export function sortable(list, { item = "li", handle = null, onChange = () => {} } = {}) {
  let drag = null;
  const items = () => [...list.querySelectorAll(`:scope > ${item}`)];
  list.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(item);
    if (!el || el.parentElement !== list) return;
    if (handle && !e.target.closest(handle)) return;
    if (e.target.closest("input, button:not(.grip), a, select, textarea")) return;
    e.preventDefault();
    drag = { el, startY: e.clientY, offset: 0 };
    el.classList.add("dragging");
    el.setPointerCapture?.(e.pointerId);
  });
  list.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const { el } = drag;
    el.style.transform = `translateY(${e.clientY - drag.startY}px)`;
    // the item under the pointer's middle line decides the new place
    const sibs = items().filter((x) => x !== el);
    const after = sibs.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    const cur = el.nextElementSibling;
    if ((after || null) !== cur) {
      const before = el.getBoundingClientRect().top;
      flip(list, item, () => list.insertBefore(el, after || null));
      drag.startY += el.getBoundingClientRect().top - before;
      el.style.transform = `translateY(${e.clientY - drag.startY}px)`;
    }
  });
  const end = () => {
    if (!drag) return;
    const { el } = drag;
    el.classList.remove("dragging");
    el.animate([{ transform: el.style.transform || "none" }, { transform: "none" }], { duration: 160, easing: "ease-out" });
    el.style.transform = "";
    drag = null;
    onChange(order(list, item));
  };
  list.addEventListener("pointerup", end);
  list.addEventListener("pointercancel", end);
  // keyboard and the ↑ ↓ buttons
  const step = (el, dir) => {
    flip(list, item, () => { if (dir < 0 && el.previousElementSibling) list.insertBefore(el, el.previousElementSibling); else if (dir > 0 && el.nextElementSibling) list.insertBefore(el.nextElementSibling, el); });
    el.focus?.();
    onChange(order(list, item));
  };
  list.addEventListener("keydown", (e) => {
    const el = e.target.closest(item);
    if (!el || !e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault(); step(el, e.key === "ArrowUp" ? -1 : 1);
  });
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-move]");
    if (!b) return;
    e.preventDefault(); step(b.closest(item), Number(b.dataset.move));
  });
}
