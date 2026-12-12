// Liên lạc với app.html của Sổ tay khi chạy trong iframe (?embed=1).
//  nhận: { sotayTheme: "dark" | "light" }
//  gửi : { sotayGP: {tab, q} }     cập nhật link chia sẻ
//        { sotayLog: {id, ten} }    nhật ký tra cứu (app.html gọi SOTAY_LOG)
//        { sotayGopY: {...} }       góp ý (app.html gửi đi)
// Trang này không tự gọi mạng ngoài.
export const isEmbed = new URLSearchParams(location.search).get("embed") === "1" && window.parent !== window;
const ORIGIN = location.protocol === "file:" ? "*" : location.origin;

export function sendParent(msg) {
  if (!isEmbed) return false;
  try { window.parent.postMessage(msg, ORIGIN); return true; } catch (e) { return false; }
}

export function applyTheme(th) {
  document.documentElement.setAttribute("data-theme", th === "dark" ? "dark" : "light");
}

export function initTheme() {
  let th = "light";
  try { th = localStorage.getItem("sotay-theme") || "light"; } catch (e) { /* bỏ qua */ }
  applyTheme(th);
  window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent) return;
    const d = ev.data;
    if (d && d.sotayTheme) applyTheme(d.sotayTheme);
  });
}

export function toggleTheme() {
  const dark = document.documentElement.getAttribute("data-theme") !== "dark";
  applyTheme(dark ? "dark" : "light");
  try { localStorage.setItem("sotay-theme", dark ? "dark" : "light"); } catch (e) { /* bỏ qua */ }
}

const seen = {};
export function logView(id, ten) {
  const now = Date.now();
  if (seen[id] && now - seen[id] < 60000) return;
  seen[id] = now;
  sendParent({ sotayLog: { id, ten } });
}
