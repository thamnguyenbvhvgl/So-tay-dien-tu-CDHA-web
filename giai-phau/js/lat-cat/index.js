// Tab "XQ · CT · MRI": xem lát cắt có nhãn cấu trúc.
// URL: #/anh?case=ct_nguc_01&plane=axial&win=lung&i=120&sel=<khóa>&lbl=outline
import { t, term, label, getMode } from "../chung/i18n.js";
import { on, writeHash } from "../chung/state.js";
import { logView } from "../chung/bridge.js";
import { whereOf } from "../chung/search.js";
import { el, infoCard, searchBox, langSwitch, toast, announce, tour, isCoarse } from "../chung/ui.js";
import { shell } from "../chung/shell.js";
import { prepare, hitTest } from "./hittest.js";

const pad4 = (i) => String(i).padStart(4, "0");
const JSON_CACHE = new Map();
function getJSON(url) {
  if (!JSON_CACHE.has(url)) {
    const p = fetch(url).then((r) => { if (!r.ok) throw new Error(url + " → " + r.status); return r.json(); });
    JSON_CACHE.set(url, p);
    p.catch(() => JSON_CACHE.delete(url));
  }
  return JSON_CACHE.get(url);
}

// bộ nhớ đệm LRU cho ảnh và đường viền
class LRU {
  constructor(max) { this.max = max; this.m = new Map(); }
  get(k) { const v = this.m.get(k); if (v !== undefined) { this.m.delete(k); this.m.set(k, v); } return v; }
  set(k, v) { this.m.set(k, v); while (this.m.size > this.max) this.m.delete(this.m.keys().next().value); }
}
const IMG = new LRU(80);
const CON = new LRU(160);

function loadImage(url) {
  let p = IMG.get(url);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => resolve(im);
      im.onerror = () => { IMG.m.delete(url); reject(new Error(url)); };
      im.src = url;
    });
    IMG.set(url, p);
  }
  return p;
}
function loadContours(url) {
  let p = CON.get(url);
  if (!p) {
    p = fetch(url).then((r) => (r.ok ? r.json() : { labels: [] })).catch(() => ({ labels: [] })).then(prepare);
    CON.set(url, p);
  }
  return p;
}

const DISPLAY = ["off", "outline", "fill"];

export async function mount(body, params, APP) {
  const CASES = (APP.data.cases.cases || []);
  const base = APP.data.base;
  const ui = shell(body, { stageClass: "img" });
  const offs = [];
  let disposed = false;

  if (!CASES.length) {
    ui.stage.appendChild(el("div", { class: "gp-overlay" }, el("div", { class: "box" }, t("error.load", { what: t("toolbar.case") }))));
    return { unmount() {} };
  }

  const st = {
    caseId: CASES.some((c) => c.id === params.case) ? params.case : CASES[0].id,
    plane: params.plane || "",
    win: params.win || "",
    i: params.i != null && params.i !== "" ? Math.max(0, parseInt(params.i, 10) - 1) : null,
    sel: params.sel || "",
    lbl: DISPLAY.includes(params.lbl) ? params.lbl : "outline",
    opacity: 0.35,
    hover: [],
  };
  let man = null;      // manifest
  let labels = {};     // khóa → { color, group, best, area }
  let cur = null;      // { img, prep, key }
  const view = { zoom: 1, px: 0, py: 0 };

  const caseInfo = (id) => CASES.find((c) => c.id === id);
  const caseName = (c) => (c ? (getMode() === "en" ? c.ten.en : c.ten.vi) || c.id : "");
  const P = () => man.planes[st.plane];
  const caseBase = () => base + "cases/" + st.caseId + "/";

  // ---------------- khung xem ----------------
  const cvs = el("canvas", { "aria-label": t("nav.imaging"), role: "img" });
  const ctx = cvs.getContext("2d");
  const orient = { t: el("div", { class: "gp-orient t" }), b: el("div", { class: "gp-orient b" }), l: el("div", { class: "gp-orient l" }), r: el("div", { class: "gp-orient r" }) };
  const tip = el("div", { class: "gp-tooltip", hidden: true });
  const spin = el("div", { class: "gp-spinner", hidden: true, "aria-hidden": "true" });
  const scoutCvs = el("canvas");
  const scout = el("div", { class: "gp-scout", title: t("scout.label"), role: "button", "aria-label": t("scout.label") }, scoutCvs);
  const fsBtn = el("button", { type: "button", class: "gp-icon-btn gp-fs", "aria-label": t("action.fullscreen"), title: t("action.fullscreen"), onclick: toggleFs }, "⤢");
  ui.stage.append(cvs, orient.t, orient.b, orient.l, orient.r, tip, spin, scout, fsBtn);
  if (!document.fullscreenEnabled) fsBtn.hidden = true;

  // thanh trượt dưới khung xem
  const range = el("input", { type: "range", min: "0", max: "0", value: "0", "aria-label": t("slider.label") });
  const pos = el("span", { class: "pos" });
  const prevB = el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("slider.prev"), onclick: () => step(-1) }, "▲");
  const nextB = el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("slider.next"), onclick: () => step(1) }, "▼");
  const source = el("details", { class: "gp-source" });
  const hintLine = el("div", { class: "gp-hintline" }, t(isCoarse() ? "hint.slices.mobile" : "hint.slices"));
  const sliderRow = el("div", { style: "display:flex;align-items:center;gap:8px;flex:1;min-width:0" }, prevB, range, nextB, pos);
  const sliderbar = el("div", { class: "gp-sliderbar" }, sliderRow, source, hintLine);
  ui.main.appendChild(sliderbar);
  ui.bottom.remove();
  range.addEventListener("input", () => goto(parseInt(range.value, 10)));
  range.addEventListener("keydown", (e) => e.stopPropagation());

  // ---------------- thanh nổi ----------------
  const crumb = el("div", { class: "crumb" });
  const tools = el("div", { style: "display:flex;align-items:center;gap:6px" });
  const moreBtn = el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("action.more"), "aria-haspopup": "true" }, "⋯");
  const menu = el("div", { class: "gp-menu" }, moreBtn);
  moreBtn.addEventListener("click", () => {
    const old = menu.querySelector(".gp-menu-pop");
    if (old) { old.remove(); return; }
    const pop = el("div", { class: "gp-menu-pop", role: "menu" },
      el("button", { type: "button", role: "menuitem", onclick: () => { copyLink(); pop.remove(); } }, t("action.copyLink")),
      document.fullscreenEnabled ? el("button", { type: "button", role: "menuitem", onclick: () => { toggleFs(); pop.remove(); } }, t("action.fullscreen")) : null,
      el("a", { role: "menuitem", href: "nguon.html", target: "_blank", rel: "noopener" }, t("action.credits")));
    menu.appendChild(pop);
    setTimeout(() => document.addEventListener("click", function h(e) { if (!menu.contains(e.target)) { pop.remove(); document.removeEventListener("click", h); } }), 0);
  });
  ui.float.append(crumb, el("span", { class: "sep" }), tools, menu);

  function seg(name, items, current, onPick) {
    const box = el("div", { class: "gp-seg", role: "group", "aria-label": name });
    items.forEach(([id, lbl]) => box.appendChild(el("button", {
      type: "button", class: id === current ? "on" : "", "aria-pressed": String(id === current), onclick: () => onPick(id),
    }, lbl)));
    return box;
  }

  function renderFloat() {
    const c = caseInfo(st.caseId);
    crumb.innerHTML = "";
    crumb.append(el("small", null, t("modality." + c.modality) + (c.drr ? " · " + t("case.drr") : "")),
      el("button", { type: "button", onclick: () => ui.openLeft() }, caseName(c)));
    tools.innerHTML = "";
    if (!man) return;
    const planes = Object.keys(man.planes);
    if (planes.length > 1) tools.appendChild(seg(t("toolbar.plane"), planes.map((p) => [p, t("plane." + p)]), st.plane, setPlane));
    if (man.windows.length > 1) {
      tools.appendChild(el("span", { class: "gp-seg-label gp-desk-only" }, t(man.modality === "MR" ? "toolbar.sequence" : "toolbar.window")));
      tools.appendChild(seg(t("toolbar.window"), man.windows.map((w) => [w, t("window." + w)]), st.win, setWin));
    }
    tools.appendChild(el("span", { class: "gp-seg-label gp-desk-only" }, t("toolbar.display")));
    tools.appendChild(seg(t("toolbar.display"), DISPLAY.map((d) => [d, t("display." + d)]), st.lbl, setDisplay));
    if (st.lbl === "fill") {
      const r = el("input", { type: "range", class: "gp-range", min: "0.1", max: "0.8", step: "0.05", value: String(st.opacity), "aria-label": t("display.opacity"), title: t("display.opacity") });
      r.addEventListener("input", () => { st.opacity = parseFloat(r.value); draw(); });
      tools.appendChild(r);
    }
  }

  // ---------------- bảng trái ----------------
  const search = searchBox({
    placeholder: t("search.placeholder"),
    filter: (k) => whereOf(k).cases.size > 0,
    describe: (r) => {
      if (labels[r.key]) return "";
      return t("search.notInCase", { cases: [...r.where.cases].map((id) => caseName(caseInfo(id))).join(", ") });
    },
    onPick: (k) => {
      if (labels[k]) { selectKey(k, { jump: true }); return; }
      const other = [...whereOf(k).cases][0];
      if (other) openCase(other, { sel: k });
    },
  });
  ui.leftHead.insertBefore(search, ui.leftHead.firstChild);
  const casesBox = el("div", { class: "gp-tree", role: "list" });
  const listBox = el("div", { class: "gp-list" });
  const collapsedGroups = new Set();

  function renderCases() {
    casesBox.innerHTML = "";
    ["XR", "CT", "MR"].forEach((m) => {
      const cs = CASES.filter((c) => c.modality === m);
      if (!cs.length) return;
      casesBox.appendChild(el("div", { class: "grp" }, t("modality." + m)));
      cs.forEach((c) => casesBox.appendChild(el("button", {
        type: "button", role: "listitem", class: c.id === st.caseId ? "on" : "", "aria-current": c.id === st.caseId ? "true" : null,
        onclick: () => { ui.closeLeft(); if (c.id !== st.caseId) openCase(c.id, {}); },
      }, el("span", null, caseName(c)), el("span", { class: "sub" }, t("count.structures", { n: (c.keys || []).length })))));
    });
  }

  let listTimer = 0;
  function renderListSoon() { clearTimeout(listTimer); listTimer = setTimeout(renderList, 120); }
  function renderList() {
    listBox.innerHTML = "";
    if (!cur || !cur.prep) return;
    const keys = [...new Set(cur.prep.labels.map((l) => l.key))];
    listBox.appendChild(el("div", { class: "gp-list-h" },
      el("span", null, t(man && man.modality === "XR" ? "list.onThisImage" : "list.onThisSlice")), el("span", null, String(keys.length))));
    const groups = {};
    keys.forEach((k) => { const g = (labels[k] && labels[k].group) || "khac"; (groups[g] = groups[g] || []).push(k); });
    Object.keys(groups).sort((a, b) => t("group." + a).localeCompare(t("group." + b), "vi")).forEach((g) => {
      const items = groups[g].map((k) => [k, label(k)]).sort((a, b) => a[1].localeCompare(b[1], "vi"));
      const closed = collapsedGroups.has(g);
      listBox.appendChild(el("button", { type: "button", class: "gp-grp-h", "aria-expanded": String(!closed),
        onclick: () => { closed ? collapsedGroups.delete(g) : collapsedGroups.add(g); renderList(); } },
      el("span", null, (closed ? "▸ " : "▾ ") + t("group." + g)), el("span", null, String(items.length))));
      if (closed) return;
      items.forEach(([k, nm]) => listBox.appendChild(el("button", {
        type: "button", class: "gp-li" + (k === st.sel ? " on" : ""), onclick: () => selectKey(k),
        onmouseenter: () => { st.hover = [k]; draw(); }, onmouseleave: () => { st.hover = []; draw(); },
      }, el("i", { class: "dot", style: "background:" + ((labels[k] && labels[k].color) || "#999") }), el("span", { class: "nm" }, nm))));
    });
  }

  function renderLeft() {
    ui.leftBody.innerHTML = "";
    ui.leftBody.append(el("div", { class: "gp-sec-title" }, t("toolbar.case")), casesBox, listBox,
      el("div", { class: "gp-sec-title" }, t("lang.label")), langSwitch(),
      el("p", null, el("a", { class: "gp-link", href: "nguon.html", target: "_blank", rel: "noopener" }, t("footer.credits") + " ›")));
    renderCases();
    renderList();
  }

  // ---------------- thông tin ----------------
  function renderInfo() {
    if (!st.sel) { ui.setInfo(null, t("panel.emptySlices")); return; }
    const k = st.sel;
    const lb = labels[k];
    const onSlice = cur && cur.prep && cur.prep.labels.some((l) => l.key === k);
    const links = [];
    if (lb && lb.best && lb.best[st.plane] != null && !onSlice) links.push({ label: t("action.gotoBest"), onClick: () => goto(lb.best[st.plane]) });
    const sys = [...whereOf(k).systems];
    if (sys.length) links.push({ label: t("action.viewIn3d"), onClick: () => { location.hash = "#/3d?he=" + encodeURIComponent(sys.join(",")) + "&sel=" + encodeURIComponent(k); } });
    const card = infoCard({
      key: k, color: lb && lb.color, links, onClose: () => selectKey(""),
      context: { case: st.caseId, plane: st.plane, i: st.i + 1 },
    });
    const others = (st.clickHits || []).filter((x) => x !== k);
    if (others.length) {
      card.appendChild(el("div", { class: "gp-list" }, el("div", { class: "gp-list-h" }, t("list.atPoint")),
        others.map((x) => el("button", { type: "button", class: "gp-li", onclick: () => selectKey(x, { keepHits: true }) },
          el("i", { class: "dot", style: "background:" + ((labels[x] && labels[x].color) || "#999") }), el("span", { class: "nm" }, label(x))))));
    }
    ui.setInfo(card);
  }

  // ---------------- vẽ ----------------
  let dpr = 1;
  function geom() {
    const p = P();
    const sx = p.spacing[0], sy = p.spacing[1];
    const W = p.w * sx, H = p.h * sy;
    // chừa phía trên cho thanh nổi
    const top = Math.min(64 * dpr, cvs.height * 0.12);
    const ah = cvs.height - top;
    const base = Math.min(cvs.width / W, ah / H) * 0.96;
    const s = base * view.zoom;
    const ox = cvs.width / 2 - (W * s) / 2 + view.px;
    const oy = top + ah / 2 - (H * s) / 2 + view.py;
    return { sx, sy, s, ox, oy, W, H };
  }

  function pathOf(l) {
    if (l.path) return l.path;
    const p = new Path2D();
    const ring = (pts) => { pts.forEach((q, j) => (j ? p.lineTo(q[0] + 0.5, q[1] + 0.5) : p.moveTo(q[0] + 0.5, q[1] + 0.5))); p.closePath(); };
    ring(l.c);
    (l.holes || []).forEach(ring);
    l.path = p;
    return p;
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cvs.width, cvs.height);
    if (!man || !cur || !cur.img) return;
    const p = P();
    const g = geom();
    ctx.setTransform(g.sx * g.s, 0, 0, g.sy * g.s, g.ox, g.oy);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cur.img, 0, 0, p.w, p.h);
    if (!cur.prep) return;
    const lw = (1.3 * dpr) / (g.s * Math.min(g.sx, g.sy));
    ctx.lineJoin = "round";
    const sel = st.sel;
    const hov = st.hover;
    // vẽ lớn trước, nhỏ sau (nhỏ nằm trên)
    for (let j = cur.prep.labels.length - 1; j >= 0; j--) {
      const l = cur.prep.labels[j];
      const isSel = l.key === sel, isHov = hov.includes(l.key);
      if (st.lbl === "off" && !isSel && !isHov) continue;
      const color = (labels[l.key] && labels[l.key].color) || "#ffffff";
      const path = pathOf(l);
      if (st.lbl === "fill" || isSel) {
        ctx.globalAlpha = isSel ? Math.max(0.45, st.opacity) : st.opacity;
        ctx.fillStyle = isSel ? "#00c2a8" : color;
        ctx.fill(path, "evenodd");
        ctx.globalAlpha = 1;
      }
      if (st.lbl !== "off" || isSel || isHov) {
        ctx.lineWidth = isSel ? lw * 2.2 : isHov ? lw * 2 : lw;
        ctx.strokeStyle = isSel ? "#00c2a8" : isHov ? "#ffffff" : color;
        ctx.stroke(path);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawScout() {
    const sc = man && man.scout && man.scout[st.plane];
    scout.hidden = !sc || isCoarse() && ui.narrow();
    if (!sc) return;
    const refPlane = sc.img.includes("coronal") ? "coronal" : "axial";
    const rp = man.planes[refPlane];
    loadImage(caseBase() + sc.img).then((im) => {
      if (disposed) return;
      const W = rp.w * rp.spacing[0], H = rp.h * rp.spacing[1];
      const cw = 220, ch = Math.round((cw * H) / W);
      scoutCvs.width = cw; scoutCvs.height = ch;
      const c = scoutCvs.getContext("2d");
      c.drawImage(im, 0, 0, cw, ch);
      const n = P().count;
      const f = (st.i + 0.5) / n;
      c.strokeStyle = "#00c2a8";
      c.lineWidth = 2;
      c.beginPath();
      if (sc.line === "h") { c.moveTo(0, f * ch); c.lineTo(cw, f * ch); } else { c.moveTo(f * cw, 0); c.lineTo(f * cw, ch); }
      c.stroke();
    }).catch(() => { scout.hidden = true; });
  }
  scout.addEventListener("click", (e) => {
    const sc = man && man.scout && man.scout[st.plane];
    if (!sc) return;
    const r = scoutCvs.getBoundingClientRect();
    const f = sc.line === "h" ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    goto(Math.floor(f * P().count));
  });

  function renderOrient() {
    const o = P().orientation || ["", "", "", ""];
    orient.t.textContent = o[0]; orient.b.textContent = o[1]; orient.l.textContent = o[2]; orient.r.textContent = o[3];
  }

  function renderSlider() {
    const n = P().count;
    range.max = String(n - 1);
    range.value = String(st.i);
    pos.textContent = t("slider.position", { plane: t("plane." + st.plane), i: st.i + 1, n });
    sliderRow.style.display = n > 1 ? "flex" : "none";
  }

  function renderSource() {
    source.innerHTML = "";
    source.append(el("summary", null, t("source.toggle")),
      el("div", null, man.nguon || ""), el("div", null, man.attribution || ""), el("div", null, "Giấy phép: " + (man.license || "")));
  }

  // ---------------- tải lát ----------------
  let token = 0;
  async function show() {
    const my = ++token;
    const p = P();
    st.i = Math.max(0, Math.min(p.count - 1, st.i));
    const b = caseBase() + st.plane + "/";
    const imgUrl = b + st.win + "/" + pad4(st.i) + ".webp";
    const conUrl = b + "contours/" + pad4(st.i) + ".json";
    renderSlider();
    drawScout();
    spin.hidden = false;
    try {
      const [img, prep] = await Promise.all([loadImage(imgUrl), loadContours(conUrl)]);
      if (my !== token || disposed) return;
      cur = { img, prep };
      spin.hidden = true;
      draw();
      renderListSoon();
      if (st.sel) renderInfoSoon();
      sync();
      prefetch();
    } catch (e) {
      if (my !== token) return;
      spin.hidden = true;
      console.error(e);
      toast(t("error.load", { what: t("plane." + st.plane) + " " + (st.i + 1) }));
    }
  }
  let infoTimer = 0;
  function renderInfoSoon() { clearTimeout(infoTimer); infoTimer = setTimeout(renderInfo, 150); }

  function prefetch() {
    const p = P();
    const b = caseBase() + st.plane + "/";
    for (let d = 1; d <= 5; d++) {
      [st.i + d, st.i - d].forEach((j) => {
        if (j < 0 || j >= p.count) return;
        loadImage(b + st.win + "/" + pad4(j) + ".webp").catch(() => {});
        loadContours(b + "contours/" + pad4(j) + ".json");
      });
    }
  }

  function goto(i) {
    if (!man) return;
    const n = P().count;
    const j = Math.max(0, Math.min(n - 1, i));
    if (j === st.i && cur) return;
    st.i = j;
    show();
  }
  const step = (d) => goto(st.i + d);

  // ---------------- thao tác ----------------
  function sync() {
    writeHash("anh", { case: st.caseId, plane: st.plane, win: st.win, i: st.i + 1, sel: st.sel, lbl: st.lbl === (man && man.modality === "XR" ? "off" : "outline") ? "" : st.lbl });
  }

  function resetView() { view.zoom = 1; view.px = 0; view.py = 0; }

  function setPlane(p) {
    if (!man.planes[p] || p === st.plane) return;
    st.plane = p;
    const lb = st.sel && labels[st.sel];
    st.i = lb && lb.best && lb.best[p] != null ? lb.best[p] : Math.floor(man.planes[p].count / 2);
    resetView();
    cur = null;
    renderFloat(); renderOrient(); show();
    announce(t("plane." + p));
  }
  function setWin(w) {
    if (!man.windows.includes(w) || w === st.win) return;
    st.win = w;
    renderFloat(); show();
  }
  function setDisplay(d) {
    st.lbl = d;
    renderFloat(); draw(); sync();
  }

  function selectKey(k, { jump, keepHits } = {}) {
    st.sel = k;
    if (!keepHits) st.clickHits = null;
    if (k) {
      announce(label(k));
      logView("gp-anh:" + st.caseId + ":" + k, label(k));
      const lb = labels[k];
      const onSlice = cur && cur.prep && cur.prep.labels.some((l) => l.key === k);
      if (jump && lb && lb.best && lb.best[st.plane] != null && !onSlice) { st.i = lb.best[st.plane]; show(); }
    }
    draw();
    renderInfo();
    renderList();
    sync();
  }

  async function openCase(id, opts) {
    const c = caseInfo(id);
    if (!c) return;
    st.caseId = id;
    cur = null;
    man = null;
    draw();
    renderCases();
    renderFloat();
    spin.hidden = false;
    try {
      const b = base + "cases/" + id + "/";
      const [m, lb] = await Promise.all([getJSON(b + "manifest.json"), getJSON(b + "labels.json")]);
      if (disposed || st.caseId !== id) return;
      man = m;
      labels = lb;
    } catch (e) {
      console.error(e);
      spin.hidden = true;
      ui.stage.appendChild(el("div", { class: "gp-overlay" }, el("div", { class: "box" }, t("error.load", { what: caseName(c) }), " ",
        el("button", { type: "button", class: "gp-btn", onclick: (ev) => { ev.target.closest(".gp-overlay").remove(); openCase(id, opts); } }, t("error.retry")))));
      return;
    }
    const planes = Object.keys(man.planes);
    st.plane = planes.includes(opts.plane) ? opts.plane : planes[0];
    st.win = man.windows.includes(opts.win) ? opts.win : man.defaultWindow || man.windows[0];
    st.sel = opts.sel && labels[opts.sel] ? opts.sel : "";
    st.clickHits = null;
    // phim X-quang chồng nhiều cấu trúc → mặc định tắt viền, rê chuột để xem tên
    st.lbl = DISPLAY.includes(opts.lbl) ? opts.lbl : man.modality === "XR" ? "off" : "outline";
    const lbs = st.sel && labels[st.sel];
    st.i = opts.i != null ? opts.i : lbs && lbs.best && lbs.best[st.plane] != null ? lbs.best[st.plane] : Math.floor(man.planes[st.plane].count / 2);
    resetView();
    renderFloat(); renderOrient(); renderSource(); renderInfo();
    await show();
    logView("gp-anh-" + id, caseName(c));
  }

  function copyLink() {
    const url = location.href;
    const done = () => toast(t("action.copied"));
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => toast(url, 6000));
    else toast(url, 6000);
  }
  function toggleFs() {
    if (document.fullscreenElement) document.exitFullscreen();
    else ui.main.requestFullscreen?.().catch(() => {});
  }

  // ---------------- kích thước ----------------
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cvs.width = Math.max(1, Math.round(ui.stage.clientWidth * dpr));
    cvs.height = Math.max(1, Math.round(ui.stage.clientHeight * dpr));
    draw();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(ui.stage);

  // ---------------- chuột / chạm ----------------
  function toImage(clientX, clientY) {
    const r = cvs.getBoundingClientRect();
    const g = geom();
    const X = (clientX - r.left) * dpr, Y = (clientY - r.top) * dpr;
    return [(X - g.ox) / (g.s * g.sx) - 0.5, (Y - g.oy) / (g.s * g.sy) - 0.5];
  }
  function hitsAt(clientX, clientY) {
    if (!man || !cur || !cur.prep) return [];
    const [x, y] = toImage(clientX, clientY);
    const p = P();
    if (x < -0.5 || y < -0.5 || x > p.w || y > p.h) return [];
    return hitTest(cur.prep, x, y);
  }
  function zoomAt(clientX, clientY, factor) {
    const r = cvs.getBoundingClientRect();
    const X = (clientX - r.left) * dpr, Y = (clientY - r.top) * dpr;
    const g0 = geom();
    const z = Math.max(1, Math.min(8, view.zoom * factor));
    if (z === view.zoom) return;
    view.zoom = z;
    const g1 = geom();
    // giữ điểm dưới con trỏ đứng yên
    const k = g1.s / g0.s;
    const ox = X - (X - g0.ox) * k, oy = Y - (Y - g0.oy) * k;
    view.px += ox - g1.ox;
    view.py += oy - g1.oy;
    if (view.zoom === 1) { view.px = 0; view.py = 0; }
    draw();
  }

  let wheelAcc = 0;
  const onWheel = (e) => {
    e.preventDefault();
    if (e.ctrlKey) { zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY / 300)); return; }
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    wheelAcc += d;
    const n = Math.trunc(wheelAcc / 50);
    if (n) { wheelAcc -= n * 50; step(n > 0 ? Math.min(n, 5) : Math.max(n, -5)); }
  };

  const ptrs = new Map();
  let gesture = null; // { kind: 'pan'|'slice'|'pinch', ... }
  const onDown = (e) => {
    cvs.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    tip.hidden = true;
    if (ptrs.size === 1) {
      gesture = { kind: e.pointerType === "mouse" ? "pan" : "slice", x0: e.clientX, y0: e.clientY, i0: st.i, px0: view.px, py0: view.py, moved: 0, t0: performance.now(), type: e.pointerType };
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      gesture = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), z0: view.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, px0: view.px, py0: view.py, moved: 99 };
    }
  };
  const onMove = (e) => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture) { hover(e); return; }
    if (gesture.kind === "pinch" && ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      zoomAt(mx, my, (gesture.z0 * d) / gesture.d0 / view.zoom);
      if (view.zoom > 1) { view.px += (mx - gesture.mx) * dpr; view.py += (my - gesture.my) * dpr; }
      gesture.mx = mx; gesture.my = my;
      draw();
      return;
    }
    const dx = e.clientX - gesture.x0, dy = e.clientY - gesture.y0;
    gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
    if (gesture.moved < 5) return;
    if (gesture.kind === "pan") {
      view.px = gesture.px0 + dx * dpr; view.py = gesture.py0 + dy * dpr; draw();
    } else if (gesture.kind === "slice") {
      if (view.zoom > 1 && Math.abs(dx) > Math.abs(dy) * 1.5) { view.px = gesture.px0 + dx * dpr; draw(); return; }
      const per = Math.max(4, ui.stage.clientHeight / Math.max(1, P().count));
      goto(gesture.i0 + Math.round(dy / per));
    }
  };
  const onUp = (e) => {
    ptrs.delete(e.pointerId);
    const g = gesture;
    if (ptrs.size === 0) gesture = null;
    if (!g || g.kind === "pinch") { if (ptrs.size === 1) gesture = null; return; }
    if (g.moved < 6 && e.button !== 2) {
      const hits = hitsAt(e.clientX, e.clientY);
      st.clickHits = hits;
      selectKey(hits[0] || "", { keepHits: true });
    }
  };
  const onCancel = (e) => { ptrs.delete(e.pointerId); gesture = null; };
  const onDbl = () => { resetView(); draw(); };
  let hoverQ = false, lastEv = null;
  function hover(e) {
    if (e.pointerType !== "mouse") return;
    lastEv = e;
    if (hoverQ) return;
    hoverQ = true;
    requestAnimationFrame(() => {
      hoverQ = false;
      if (!lastEv) return;
      const hits = hitsAt(lastEv.clientX, lastEv.clientY);
      const multi = man && man.modality === "XR";
      const show = multi ? hits.slice(0, 4) : hits.slice(0, 1);
      const changed = show.join("|") !== st.hover.join("|");
      st.hover = show;
      if (changed) draw();
      if (show.length) {
        const r = ui.stage.getBoundingClientRect();
        tip.innerHTML = "";
        show.forEach((k, j) => {
          if (j) tip.appendChild(el("br"));
          tip.appendChild(document.createTextNode(label(k)));
        });
        if (!multi && term(show[0]).latin) tip.appendChild(el("span", { class: "sb" }, term(show[0]).latin));
        tip.style.left = lastEv.clientX - r.left + "px";
        tip.style.top = lastEv.clientY - r.top + "px";
        tip.hidden = false;
        cvs.style.cursor = "pointer";
      } else {
        tip.hidden = true;
        cvs.style.cursor = view.zoom > 1 ? "grab" : "";
      }
    });
  }
  const onLeave = () => { lastEv = null; tip.hidden = true; if (st.hover.length) { st.hover = []; draw(); } };
  cvs.addEventListener("wheel", onWheel, { passive: false });
  cvs.addEventListener("pointerdown", onDown);
  cvs.addEventListener("pointermove", onMove);
  cvs.addEventListener("pointerup", onUp);
  cvs.addEventListener("pointercancel", onCancel);
  cvs.addEventListener("pointerleave", onLeave);
  cvs.addEventListener("dblclick", onDbl);
  cvs.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---------------- phím tắt ----------------
  const onKey = (e) => {
    if (e.target.closest && e.target.closest("input,textarea,select")) return;
    if (e.ctrlKey || e.metaKey || e.altKey || !man) return;
    const k = e.key;
    const planes = Object.keys(man.planes);
    if (k === "ArrowUp" || k === "ArrowLeft") step(-1);
    else if (k === "ArrowDown" || k === "ArrowRight") step(1);
    else if (k === "PageUp") step(-10);
    else if (k === "PageDown") step(10);
    else if (k === "Home") goto(0);
    else if (k === "End") goto(P().count - 1);
    else if (k === "a" || k === "A") setPlane("axial");
    else if (k === "s" || k === "S") setPlane("sagittal");
    else if (k === "c" || k === "C") setPlane("coronal");
    else if (k === "p" || k === "P") setPlane(planes.includes("pa") ? "pa" : st.plane);
    else if ((k === "w" || k === "W") && man.windows.length > 1) setWin(man.windows[(man.windows.indexOf(st.win) + 1) % man.windows.length]);
    else if (k === "l" || k === "L") setDisplay(DISPLAY[(DISPLAY.indexOf(st.lbl) + 1) % DISPLAY.length]);
    else if (k === "/") search.focus();
    else if (k === "Escape") { if (st.sel) selectKey(""); }
    else if (k === "+" || k === "=") zoomAt(cvs.getBoundingClientRect().left + cvs.clientWidth / 2, cvs.getBoundingClientRect().top + cvs.clientHeight / 2, 1.25);
    else if (k === "-") zoomAt(cvs.getBoundingClientRect().left + cvs.clientWidth / 2, cvs.getBoundingClientRect().top + cvs.clientHeight / 2, 0.8);
    else if (k === "0" || k === "r" || k === "R") { resetView(); draw(); }
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  offs.push(on("lang", () => { renderLeft(); renderFloat(); renderInfo(); renderSlider(); draw(); }));

  // ---------------- khởi động ----------------
  renderLeft();
  resize();
  await openCase(st.caseId, { plane: params.plane, win: params.win, i: st.i, sel: st.sel, lbl: params.lbl });
  if (!disposed) tour("anh", [t("tour.slices.1"), t("tour.slices.2"), t("tour.slices.3")], ui.stage);

  return {
    unmount() {
      disposed = true;
      ro.disconnect();
      document.removeEventListener("keydown", onKey);
      offs.forEach((f) => f());
      clearTimeout(listTimer); clearTimeout(infoTimer);
    },
  };
}
