// Thành phần giao diện dùng chung: phần tử DOM, thông báo, thẻ thông tin cấu trúc,
// khung góp ý, chọn ngôn ngữ, ô tìm kiếm, hướng dẫn lần đầu.
import { t, term, getMode, setMode } from "./i18n.js";
import { search } from "./search.js";
import { sendParent, isEmbed } from "./bridge.js";

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return n;
}

// ---------- thông báo ngắn ----------
let toastBox;
export function toast(msg, ms = 2600) {
  if (!toastBox) {
    toastBox = el("div", { class: "gp-toast", role: "status", "aria-live": "polite" });
    document.body.appendChild(toastBox);
  }
  toastBox.textContent = msg;
  toastBox.classList.add("show");
  clearTimeout(toastBox._t);
  toastBox._t = setTimeout(() => toastBox.classList.remove("show"), ms);
}

// ---------- vùng thông báo cho trình đọc màn hình ----------
let live;
export function announce(msg) {
  if (!live) {
    live = el("div", { class: "sr-only", "aria-live": "polite" });
    document.body.appendChild(live);
  }
  live.textContent = msg;
}

// ---------- chọn ngôn ngữ VI / EN+VI / EN ----------
export function langSwitch() {
  const box = el("div", { class: "gp-seg gp-lang", role: "group", "aria-label": t("lang.label") });
  const modes = ["vi", "envi", "en"];
  const render = () => {
    box.innerHTML = "";
    modes.forEach((m) => {
      box.appendChild(el("button", {
        type: "button", class: getMode() === m ? "on" : "", "aria-pressed": String(getMode() === m),
        onclick: () => setMode(m),
      }, t("lang." + m)));
    });
  };
  render();
  box._render = render;
  return box;
}

// ---------- ô tìm kiếm có gợi ý ----------
// opts: { placeholder, onPick(key), extra(query) → [{label, sub, onPick}] , describe(result) → chuỗi phụ }
export function searchBox(opts) {
  const input = el("input", {
    type: "search", class: "gp-search-in", placeholder: opts.placeholder, "aria-label": opts.placeholder,
    autocomplete: "off", spellcheck: "false", role: "combobox", "aria-expanded": "false", "aria-autocomplete": "list",
  });
  const list = el("div", { class: "gp-search-list", role: "listbox", hidden: true });
  const wrap = el("div", { class: "gp-search" }, el("span", { class: "gp-search-ic", "aria-hidden": "true" }, "⌕"), input, list);
  let items = [];
  let sel = -1;
  const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); sel = -1; };
  const pick = (i) => { const it = items[i]; if (!it) return; close(); input.value = ""; input.blur(); it.onPick(); };
  const render = () => {
    const q = input.value.trim();
    list.innerHTML = "";
    items = [];
    if (!q) { close(); return; }
    (opts.extra ? opts.extra(q) : []).forEach((x) => items.push(x));
    search(q, { filter: opts.filter }).forEach((r) => {
      const tm = term(r.key);
      items.push({ label: tm.name, sub: [tm.sub, opts.describe ? opts.describe(r) : ""].filter(Boolean).join(" · "), onPick: () => opts.onPick(r.key, r) });
    });
    items = items.slice(0, 10);
    if (!items.length) {
      list.appendChild(el("div", { class: "gp-search-empty" }, t("search.empty", { q })));
    }
    items.forEach((it, i) => {
      list.appendChild(el("button", {
        type: "button", class: "gp-search-item" + (i === sel ? " sel" : ""), role: "option",
        onmousedown: (e) => { e.preventDefault(); pick(i); },
      }, el("span", { class: "nm" }, it.label), it.sub ? el("span", { class: "sb" }, it.sub) : null));
    });
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };
  input.addEventListener("input", () => { sel = -1; render(); });
  input.addEventListener("focus", render);
  input.addEventListener("blur", () => setTimeout(close, 150));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      [...list.querySelectorAll(".gp-search-item")].forEach((b, i) => b.classList.toggle("sel", i === sel));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(sel >= 0 ? sel : 0);
    } else if (e.key === "Escape") {
      close();
      input.blur();
    }
    e.stopPropagation();
  });
  wrap.focus = () => input.focus();
  wrap.input = input;
  return wrap;
}

// ---------- thẻ thông tin cấu trúc ----------
// opts: { key, onClose, actions: [{label, onClick, cls}], links: [{label, onClick}], context: {...} }
export function infoCard(opts) {
  const tm = term(opts.key);
  const card = el("div", { class: "gp-info" });
  const head = el("div", { class: "gp-info-head" },
    el("div", null,
      el("h3", { class: "gp-info-name" }, tm.name),
      tm.sub ? el("div", { class: "gp-info-sub" }, tm.sub) : null,
      tm.latin ? el("div", { class: "gp-info-latin", lang: "la" }, tm.latin) : null),
    opts.onClose ? el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("panel.close"), onclick: opts.onClose }, "✕") : null);
  card.appendChild(head);
  const meta = el("div", { class: "gp-info-meta" });
  if (tm.group) meta.appendChild(el("span", { class: "gp-chip-mini" }, el("i", { class: "dot", style: "background:" + (opts.color || "var(--text-soft)") }), t("group." + tm.group)));
  if (tm.auto && getMode() !== "en") {
    meta.appendChild(el("span", { class: "gp-auto", tabindex: "0", title: t("auto.tip"), "aria-label": t("auto.badge") + ". " + t("auto.tip") }, t("auto.badge")));
  }
  card.appendChild(meta);
  if (tm.desc) card.appendChild(el("p", { class: "gp-info-desc" }, tm.desc));
  if (opts.actions && opts.actions.length) {
    card.appendChild(el("div", { class: "gp-info-actions" }, opts.actions.map((a) =>
      el("button", { type: "button", class: "gp-btn " + (a.cls || ""), onclick: a.onClick, "aria-pressed": a.pressed == null ? null : String(!!a.pressed) }, a.label))));
  }
  const links = el("div", { class: "gp-info-links" });
  (opts.links || []).forEach((l) => links.appendChild(el("button", { type: "button", class: "gp-link", onclick: l.onClick }, l.label + " ›")));
  const fbBox = el("div", { class: "gp-fb-wrap" });
  links.appendChild(el("button", { type: "button", class: "gp-link", onclick: () => {
    fbBox.innerHTML = "";
    fbBox.appendChild(feedbackForm(opts.key, opts.context || {}, () => { fbBox.innerHTML = ""; }));
  } }, "💬 " + t("action.feedback")));
  card.appendChild(links);
  card.appendChild(fbBox);
  return card;
}

// ---------- khung góp ý ----------
let lastSent = 0;
export function feedbackForm(key, context, onDone) {
  const tm = term(key);
  const types = ["ten", "vien", "mota", "khac"];
  const sel = el("select", { class: "gp-in" }, types.map((x) => el("option", { value: x }, t("fb.type." + x))));
  if (!context.case) sel.querySelector('option[value="vien"]').remove();
  const sug = el("input", { class: "gp-in", type: "text", maxlength: "120" });
  const note = el("textarea", { class: "gp-in", rows: "3", maxlength: "500" });
  const msg = el("div", { class: "gp-fb-msg", role: "status" });
  const form = el("form", { class: "gp-fb" },
    el("div", { class: "gp-fb-title" }, t("fb.title", { name: tm.name })),
    el("label", null, t("fb.type"), sel),
    el("label", null, t("fb.suggest"), sug),
    el("label", null, t("fb.note"), note),
    el("div", { class: "gp-fb-warn" }, "⚠ " + t("fb.noPHI")),
    msg,
    el("div", { class: "gp-fb-btns" },
      el("button", { type: "button", class: "gp-btn", onclick: onDone }, t("fb.cancel")),
      el("button", { type: "submit", class: "gp-btn primary" }, t("fb.send"))));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastSent < 30000) { msg.textContent = t("fb.wait", { s: Math.ceil((30000 - (now - lastSent)) / 1000) }); return; }
    if (!sug.value.trim() && !note.value.trim()) { msg.textContent = t("fb.empty"); return; }
    const payload = {
      key, loai: sel.value, de_xuat: sug.value.trim(), ghi_chu: note.value.trim(),
      ten_hien: tm.vi, ten_en: tm.en, trang_thai: tm.auto ? "tu_dong" : "",
      vi_tri: context.case ? [context.case, context.plane, context.i].filter((x) => x != null && x !== "").join("/") : (context.scene || "3d"),
      url: location.hash,
    };
    if (!isEmbed || !sendParent({ sotayGopY: payload })) { msg.textContent = t("fb.offline"); return; }
    lastSent = now;
    toast(t("fb.sent"));
    onDone();
  });
  setTimeout(() => sel.focus(), 0);
  return form;
}

// ---------- hướng dẫn lần đầu ----------
export function tour(id, steps, anchor) {
  const k = "gp-tour-" + id;
  try { if (localStorage.getItem(k)) return; } catch (e) { return; }
  let i = 0;
  const box = el("div", { class: "gp-tour", role: "dialog", "aria-live": "polite" });
  const done = () => { box.remove(); try { localStorage.setItem(k, "1"); } catch (e) { /* bỏ qua */ } };
  const render = () => {
    box.innerHTML = "";
    box.appendChild(el("div", { class: "gp-tour-step" }, (i + 1) + "/" + steps.length));
    box.appendChild(el("p", null, steps[i]));
    box.appendChild(el("div", { class: "gp-tour-btns" },
      el("button", { type: "button", class: "gp-btn", onclick: done }, t("tour.skip")),
      el("button", { type: "button", class: "gp-btn primary", onclick: () => { i += 1; if (i >= steps.length) done(); else render(); } },
        i === steps.length - 1 ? t("tour.done") : t("tour.next"))));
  };
  render();
  anchor.appendChild(box);
}

export const isCoarse = () => window.matchMedia("(pointer: coarse)").matches;
export const isNarrow = () => window.matchMedia("(max-width: 767px)").matches;
