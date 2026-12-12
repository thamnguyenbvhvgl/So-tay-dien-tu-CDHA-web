// Khởi động phân hệ Giải phẫu hình ảnh.
//  index.html#/3d?…   → Mô hình 3D
//  index.html#/anh?…  → XQ · CT · MRI
//  ?embed=1           → chạy trong iframe của Sổ tay (app.html giữ thanh app và tab phụ)
import { DATA_BASE, VERSION } from "./cau-hinh.js";
import { initI18n, t, onModeChange } from "./chung/i18n.js";
import { initTheme, isEmbed, toggleTheme } from "./chung/bridge.js";
import { parseHash, emit } from "./chung/state.js";
import { buildIndex, addWhere } from "./chung/search.js";
import { el, langSwitch } from "./chung/ui.js";

const root = document.getElementById("gp-app");

async function getJSON(url) {
  const r = await fetch(url, { cache: "force-cache" });
  if (!r.ok) throw new Error(url + " → " + r.status);
  return r.json();
}

export const APP = {
  data: {},        // models, cases, systems, scenes
  tab: "",
  mounted: null,   // { unmount() }
  open: null,      // open(tab, params)
};

async function boot() {
  initTheme();
  const v = "?v=" + VERSION;
  const [ui, terms, models, cases, systems, scenes] = await Promise.all([
    getJSON("i18n/ui.json" + v),
    getJSON("i18n/terms.json" + v),
    getJSON("data/models.json" + v),
    getJSON("data/cases.json" + v).catch(() => ({ cases: [] })),
    getJSON("data/systems.json" + v),
    getJSON("data/scenes.json" + v),
  ]);
  initI18n(ui, terms);
  APP.data = { models, cases, systems, scenes, base: DATA_BASE };

  // nơi mỗi khóa có mặt (để tìm kiếm và liên kết 3D ↔ lát cắt)
  Object.keys(models.objects).forEach((sys) => models.objects[sys].forEach((o) => o.k && addWhere(o.k, "systems", sys)));
  (cases.cases || []).forEach((c) => (c.keys || []).forEach((k) => addWhere(k, "cases", c.id)));
  buildIndex(terms);

  document.title = t("app.title") + " — Sổ tay CĐHA";
  APP.open = open;
  window.addEventListener("hashchange", () => {
    const h = parseHash();
    if (h.tab && h.tab !== APP.tab) open(h.tab, h.params);
  });
  onModeChange(() => emit("lang"));
  const h = parseHash();
  open(h.tab || "3d", h.params);
  root.removeAttribute("aria-busy");
}

function topBar(tab) {
  if (isEmbed) return null;
  const mk = (id, label) => el("button", {
    type: "button", class: "gp-tab" + (tab === id ? " on" : ""), "aria-pressed": String(tab === id),
    onclick: () => { location.hash = "#/" + id; },
  }, label);
  return el("header", { class: "gp-top" },
    el("h1", null, t("app.title")),
    el("nav", { class: "gp-tabs", "aria-label": t("app.title") }, mk("anh", t("nav.imaging")), mk("3d", t("nav.model3d"))),
    el("span", { class: "sp" }),
    el("a", { class: "gp-btn", href: "../app.html", style: "display:inline-flex;align-items:center;text-decoration:none" }, "← Sổ tay"),
    el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("theme.toggle"), onclick: toggleTheme }, "◐"));
}

async function open(tab, params) {
  if (APP.mounted) { try { APP.mounted.unmount(); } catch (e) { console.error(e); } APP.mounted = null; }
  APP.tab = tab;
  root.innerHTML = "";
  const bar = topBar(tab);
  if (bar) root.appendChild(bar);
  const body = el("div", { class: "gp-body" });
  root.appendChild(body);
  try {
    const mod = tab === "anh" ? await import("./lat-cat/index.js") : await import("./mo-hinh-3d/index.js");
    APP.mounted = await mod.mount(body, params || {}, APP);
  } catch (e) {
    console.error(e);
    body.appendChild(el("div", { class: "gp-overlay" }, el("div", { class: "box" }, t("error.load", { what: tab }), " ",
      el("button", { type: "button", class: "gp-btn", onclick: () => open(tab, params) }, t("error.retry")))));
  }
}

export { langSwitch };

boot().catch((e) => {
  console.error(e);
  root.innerHTML = "";
  root.appendChild(el("div", { class: "gp-overlay" }, el("div", { class: "box" },
    "Không tải được dữ liệu phân hệ Giải phẫu. ", el("button", { type: "button", class: "gp-btn", onclick: () => location.reload() }, "Thử lại"))));
});
