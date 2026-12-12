// Chữ giao diện + thuật ngữ. Ba chế độ: "vi" | "envi" | "en".
//  t(key, params)  → chữ giao diện (EN khi chế độ "en", còn lại tiếng Việt)
//  term(key)       → { name, sub, latin, group, auto, desc, en, vi }
//  label(key)      → tên ngắn để vẽ trên ảnh / tooltip theo chế độ
const LS = "gp-lang";
let UI = { vi: {}, en: {} };
let TERMS = {};
let mode = "vi";
const subs = new Set();

export function initI18n(ui, terms) {
  UI = ui;
  TERMS = terms;
  try {
    const m = localStorage.getItem(LS);
    if (m === "vi" || m === "en" || m === "envi") mode = m;
  } catch (e) { /* localStorage có thể bị chặn */ }
}

export const getMode = () => mode;
export function setMode(m, silent) {
  if (m !== "vi" && m !== "en" && m !== "envi") return;
  if (m === mode) return;
  mode = m;
  try { localStorage.setItem(LS, m); } catch (e) { /* bỏ qua */ }
  if (!silent) subs.forEach((f) => f(m));
}
export const onModeChange = (f) => { subs.add(f); return () => subs.delete(f); };

function fill(s, params) {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? params[k] : "{" + k + "}"));
}

export function t(key, params) {
  const lang = mode === "en" ? "en" : "vi";
  const s = UI[lang][key] != null ? UI[lang][key] : (UI.vi[key] != null ? UI.vi[key] : key);
  return fill(s, params);
}

export const hasTerm = (key) => Object.prototype.hasOwnProperty.call(TERMS, key);
export const allTerms = () => TERMS;

function rawName(key, lang) {
  const d = TERMS[key];
  if (!d) return key.replace(/_/g, " ");
  return (lang === "vi" ? d.vi : d.en) || d.en || d.vi || key;
}

export function term(key) {
  const d = TERMS[key] || {};
  const vi = rawName(key, "vi");
  const en = rawName(key, "en");
  let name, sub;
  if (mode === "en") { name = en; sub = vi !== en ? vi : ""; }
  else { name = vi; sub = en !== vi ? en : ""; }
  return {
    key, vi, en, name, sub,
    latin: d.la || "",
    group: d.g || "",
    auto: d.s === "tu_dong" && !!d.vi,
    desc: (mode === "en" ? d.de : d.d) || "",
  };
}

export function label(key) {
  const vi = rawName(key, "vi");
  const en = rawName(key, "en");
  if (mode === "en") return en;
  if (mode === "envi" && en && en !== vi) return vi + " (" + en + ")";
  return vi;
}
