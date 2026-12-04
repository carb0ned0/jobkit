// Sheets on phones, and safe dialogs everywhere.
//   On a phone (under 600 px) every dialog (.modal > .modal-box) and the side panel (#drawer) slides up from the
//   bottom as a sheet with a grab handle (CSS does the look). Pull it down to close: by the handle, or anywhere
//   on it while it is scrolled to the top. Its close button always works too: a gesture is never the only way.
//   On every screen, Tab and Shift+Tab stay inside the open dialog, as they should for aria-modal.
const COMPACT = "(max-width: 599px)";
const CLOSE = '[data-mact="close"], [data-dact="close"], [data-r="cancel"], [data-close], [aria-label="Close"]';
const doc = typeof document !== "undefined" ? document : null;

// The dialog the keyboard and gestures act on: the newest open one.
export function topDialog() {
  const open = [...doc.querySelectorAll("body > .modal:not([hidden]), #modal:not([hidden])")].filter((m) => m.querySelector(".modal-box, .sheet-box"));
  if (open.length) return open[open.length - 1].querySelector(".modal-box, .sheet-box");
  const d = doc.getElementById("drawer");
  return d && !d.hidden && !d.classList.contains("out") ? d : null;
}
const focusables = (root) => [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
  .filter((el) => el.offsetParent !== null || el === doc.activeElement);

// How far a pull must go (px) or how fast (px per ms) to close the sheet.
export const shouldClose = (dy, ms, height) => dy > Math.min(140, Math.max(70, height * 0.25)) || (dy > 24 && dy / Math.max(1, ms) > 0.6);

function addHandle(box) {
  if (box.querySelector(":scope > .sheet-handle")) return;
  const h = doc.createElement("div");
  h.className = "sheet-handle"; h.setAttribute("aria-hidden", "true");
  box.prepend(h);
}

function swipe(box) {
  let start = null;
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !matchMedia(COMPACT).matches) return;
    const onHandle = e.target.closest(".sheet-handle, .modal-box > form > .spread:first-child, .modal-box > .spread:first-child");
    if (!onHandle && box.scrollTop > 0) return;
    if (e.target.closest("input, textarea, select, [contenteditable], .table-wrap, pre, .tabs")) return;
    start = { y: e.clientY, x: e.clientX, t: performance.now(), dy: 0, id: e.pointerId, moving: false };
  }, { passive: true });
  box.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dy = e.clientY - start.y, dx = Math.abs(e.clientX - start.x);
    if (!start.moving && (dy < 8 || dx > dy)) { if (dy < -4 || dx > 12) start = null; return; } // scrolling up or sideways: not a pull
    start.moving = true; start.dy = Math.max(0, dy);
    box.style.transition = "none";
    box.style.transform = `translateY(${start.dy}px)`;
  }, { passive: true });
  const end = () => {
    if (!start) return;
    const s = start; start = null;
    box.style.transition = ""; box.style.transform = "";
    if (s.moving && shouldClose(s.dy, performance.now() - s.t, box.offsetHeight)) close(box);
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", () => { start = null; box.style.transition = ""; box.style.transform = ""; });
}

export function close(box) {
  const btn = box.querySelector(CLOSE);
  if (btn) btn.click();
  else doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

function enhance(box) {
  addHandle(box); // the side panel's content is replaced on each open, so the handle is added again
  if (box.dataset.sheet) return;
  box.dataset.sheet = "1";
  swipe(box);
}

export function setup() {
  if (!doc) return;
  const scan = () => {
    doc.querySelectorAll(".modal-box, .sheet-box").forEach(enhance);
    const d = doc.getElementById("drawer");
    if (d && !d.hidden && d.firstElementChild) enhance(d);
  };
  new MutationObserver(scan).observe(doc.body, { childList: true, subtree: false });
  for (const id of ["modal", "drawer"]) { const el = doc.getElementById(id); if (el) new MutationObserver(scan).observe(el, { childList: true }); }
  // Tab stays inside the open dialog
  doc.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const box = topDialog();
    if (!box) return;
    const list = focusables(box);
    if (!list.length) { e.preventDefault(); box.setAttribute("tabindex", "-1"); box.focus(); return; }
    const first = list[0], last = list[list.length - 1];
    if (!box.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  // the phone keyboard must not cover the field being typed in
  doc.addEventListener("focusin", (e) => {
    if (!matchMedia(COMPACT).matches || !e.target.matches?.("input, textarea, select")) return;
    setTimeout(() => e.target.scrollIntoView?.({ block: "nearest" }), 280);
  });
}
