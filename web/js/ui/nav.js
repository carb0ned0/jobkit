// The side menu: fold the "You" group, and the rail's "More" pop-up that lists every page.
// The rail shows 6 main pages (links with data-rail). Every other page is one click away in More.
const FOLD_KEY = "jobkit-nav-fold";

// The pages of the menu, grouped as in the full sidebar: [{title, links: [{href, label, icon, area, nav}]}]
export function groups(nav) {
  const out = [{ title: "", links: [] }];
  for (const el of nav.children) {
    if (el.matches("a[data-nav]")) out[0].links.push(item(el));
    else if (el.classList.contains("nav-group")) out.push({ title: el.querySelector(".nav-label span")?.textContent || "", links: [...el.querySelectorAll("a[data-nav]")].map(item) });
  }
  return out.filter((g) => g.links.length);
}
const item = (a) => ({ href: a.getAttribute("href"), label: a.querySelector(".lbl")?.textContent || a.title, icon: a.querySelector("use")?.getAttribute("href") || "", area: a.dataset.area, nav: a.dataset.nav, rail: !!a.dataset.rail, on: a.classList.contains("on") });

export function setupNav() {
  const nav = document.getElementById("nav"), more = document.getElementById("rail-more");
  if (!nav) return;
  // fold "You"
  const fold = nav.querySelector(".nav-fold");
  let folded = {};
  try { folded = JSON.parse(localStorage.getItem(FOLD_KEY) || "{}"); } catch { /* storage blocked */ }
  if (fold && folded.you) fold.setAttribute("aria-expanded", "false");
  fold?.addEventListener("click", () => {
    const open = fold.getAttribute("aria-expanded") !== "true";
    fold.setAttribute("aria-expanded", String(open));
    try { localStorage.setItem(FOLD_KEY, JSON.stringify({ ...folded, you: !open })); } catch { /* fine */ }
  });
  // More pop-up
  let pop = null;
  const close = (focus = false) => { if (!pop) return; pop.remove(); pop = null; more.setAttribute("aria-expanded", "false"); if (focus) more.focus(); };
  const open = () => {
    pop = document.createElement("div");
    pop.className = "rail-pop"; pop.id = "rail-pop"; pop.setAttribute("role", "menu"); pop.setAttribute("aria-label", "All pages");
    pop.innerHTML = groups(nav).map((g) => `${g.title ? `<h4>${g.title}</h4>` : ""}${g.links.map((l) => `<a role="menuitem" href="${l.href}" data-area="${l.area}" class="${l.on ? "on" : ""}"${l.on ? ' aria-current="page"' : ""}><svg aria-hidden="true"><use href="${l.icon}"/></svg>${l.label}</a>`).join("")}`).join("");
    document.body.append(pop);
    const r = more.getBoundingClientRect(), h = pop.offsetHeight;
    pop.style.left = `${r.right + 10}px`;
    pop.style.top = `${Math.max(8, Math.min(r.top - 40, innerHeight - h - 8))}px`;
    more.setAttribute("aria-expanded", "true");
    (pop.querySelector("a.on") || pop.querySelector("a"))?.focus();
    pop.addEventListener("click", (e) => { if (e.target.closest("a")) close(); });
    pop.addEventListener("keydown", (e) => {
      const items = [...pop.querySelectorAll("a")], i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
      if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
      if (e.key === "Escape") { e.stopPropagation(); close(true); }
      if (e.key === "Tab") close();
    });
  };
  more?.addEventListener("click", (e) => { e.stopPropagation(); pop ? close() : open(); });
  document.addEventListener("click", (e) => { if (pop && !e.target.closest("#rail-pop")) close(); });
  window.addEventListener("hashchange", () => close());
  window.addEventListener("resize", () => close());
}

// After each page change: when the page is not one of the 6 rail pages, "More" shows it is there.
export function markMore() {
  const more = document.getElementById("rail-more"), on = document.querySelector("#nav a.on");
  if (more) more.classList.toggle("on", !!on && !on.dataset.rail);
}

// Phones: "More" in the bottom bar opens a sheet with every page as a tile, grouped as in the menu.
export function openMore() {
  const old = document.getElementById("more-sheet");
  if (old) return closeMore();
  const nav = document.getElementById("nav"), btn = document.getElementById("more");
  const opener = document.activeElement;
  const wrap = document.createElement("div");
  wrap.className = "modal more-modal"; wrap.id = "more-sheet";
  const tiles = groups(nav).map((g) => `<section class="more-group">${g.title ? `<h3>${g.title}</h3>` : ""}<div class="more-grid">${g.links.map((l) => `<a href="${l.href}" class="more-tile${l.on ? " on" : ""}" data-area="${l.area}"${l.on ? ' aria-current="page"' : ""}><span class="ic"><svg aria-hidden="true"><use href="${l.icon}"/></svg></span><span class="lbl">${l.label}</span></a>`).join("")}</div></section>`).join("");
  wrap.innerHTML = `<div class="modal-box more-box" role="dialog" aria-modal="true" aria-labelledby="more-title"><div class="spread mb"><h2 id="more-title">All pages</h2><button type="button" class="ghost icon" data-close aria-label="Close"><svg aria-hidden="true"><use href="#i-close"/></svg></button></div>${tiles}<div class="more-extra" id="more-extra"></div><p class="faint small more-ver">JobKit ${document.documentElement.dataset.version || ""}</p></div>`;
  document.body.append(wrap);
  btn?.setAttribute("aria-expanded", "true");
  const done = () => closeMore(opener);
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-close], a[href]")) done(); });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); done(); } });
  window.addEventListener("hashchange", () => closeMore(), { once: true });
  document.dispatchEvent(new CustomEvent("more-open", { detail: wrap.querySelector("#more-extra") }));
  (wrap.querySelector(".more-tile.on") || wrap.querySelector("[data-close]"))?.focus();
}
export function closeMore(refocus = null) {
  const s = document.getElementById("more-sheet");
  if (!s) return;
  s.remove();
  document.getElementById("more")?.setAttribute("aria-expanded", "false");
  refocus?.focus?.();
}
