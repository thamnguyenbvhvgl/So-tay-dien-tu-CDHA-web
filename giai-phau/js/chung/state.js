// Kho trạng thái nhỏ + đồng bộ URL (#/3d?scene=…&sel=… hoặc #/anh?case=…).
// Trong khung nhúng của Sổ tay: báo trạng thái lên app.html để cập nhật link chia sẻ.
import { sendParent, isEmbed } from "./bridge.js";

const listeners = new Map();

export function on(evt, f) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(f);
  return () => listeners.get(evt).delete(f);
}
export function emit(evt, data) {
  (listeners.get(evt) || []).forEach((f) => {
    try { f(data); } catch (e) { console.error(e); }
  });
}

export function parseHash(h) {
  const s = (h || location.hash || "").replace(/^#\/?/, "");
  const [path, q] = s.split("?");
  const params = {};
  new URLSearchParams(q || "").forEach((v, k) => { params[k] = v; });
  return { tab: path === "3d" ? "3d" : path === "anh" ? "anh" : "", params };
}

let timer = 0;
export function writeHash(tab, params) {
  const q = new URLSearchParams();
  Object.keys(params).forEach((k) => {
    const v = params[k];
    if (v !== "" && v != null && v !== false) q.set(k, String(v));
  });
  const qs = q.toString();
  const h = "#/" + tab + (qs ? "?" + qs : "");
  clearTimeout(timer);
  // gom các thay đổi liên tiếp (cuộn lát) để không spam lịch sử
  timer = setTimeout(() => {
    try { history.replaceState(null, "", location.pathname + location.search + h); } catch (e) { /* bỏ qua */ }
    if (isEmbed) sendParent({ sotayGP: { tab, q: qs } });
  }, 250);
}
