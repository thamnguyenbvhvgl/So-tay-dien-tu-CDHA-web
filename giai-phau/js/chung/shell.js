// Khung giao diện chung của hai tab: bảng trái · khung xem (thanh nổi + sân khấu + đáy) · bảng phải.
// Điện thoại: bảng trái là ngăn kéo, bảng phải là tấm trượt đáy 3 nấc (peek / half / full).
import { el } from "./ui.js";
import { t } from "./i18n.js";

export function shell(body, { stageClass }) {
  const narrow = () => window.matchMedia("(max-width: 767px)").matches;

  // ----- bảng trái -----
  const collapseBtn = el("button", { type: "button", class: "gp-icon-btn gp-desk-only", "aria-label": t("panel.collapse"), title: t("panel.collapse") }, "‹");
  const leftHead = el("div", { class: "gp-left-head" });
  const leftBody = el("div", { class: "gp-left-body" });
  const left = el("aside", { class: "gp-left" }, leftHead, leftBody);
  let scrim = null;

  const closeLeft = () => {
    left.classList.remove("open");
    if (scrim) { scrim.remove(); scrim = null; }
  };
  const openLeft = () => {
    left.classList.add("open");
    if (!scrim) {
      scrim = el("div", { class: "gp-scrim", onclick: closeLeft });
      body.appendChild(scrim);
    }
  };
  collapseBtn.addEventListener("click", () => {
    const c = left.classList.toggle("collapsed");
    collapseBtn.textContent = c ? "›" : "‹";
    collapseBtn.setAttribute("aria-label", c ? t("panel.expand") : t("panel.collapse"));
    collapseBtn.title = collapseBtn.getAttribute("aria-label");
    window.dispatchEvent(new Event("resize"));
  });
  const menuBtn = el("button", { type: "button", class: "gp-icon-btn gp-mob-only", "aria-label": t("panel.expand"), onclick: openLeft }, "☰");

  // ----- khung xem -----
  const float = el("div", { class: "gp-float" }, menuBtn);
  const stage = el("div", { class: "gp-stage " + stageClass, tabindex: "0" });
  const bottom = el("div", { class: "gp-bottom" });
  const main = el("main", { class: "gp-main has-sheet" }, float, stage, bottom);

  // ----- bảng phải / tấm trượt -----
  const grab = el("div", { class: "gp-grab", role: "button", tabindex: "0", "aria-label": t("panel.title") }, el("i"));
  const rightBody = el("div", { class: "gp-right-body" });
  const right = el("aside", { class: "gp-right", "data-snap": "peek", "aria-label": t("panel.title") }, grab, rightBody);
  const snaps = ["peek", "half", "full"];
  const setSnap = (s) => right.setAttribute("data-snap", s);
  grab.addEventListener("click", () => {
    const i = snaps.indexOf(right.getAttribute("data-snap"));
    setSnap(snaps[(i + 1) % snaps.length]);
  });
  // kéo tay cầm lên/xuống
  let gy = null;
  grab.addEventListener("pointerdown", (e) => { gy = e.clientY; grab.setPointerCapture(e.pointerId); });
  grab.addEventListener("pointerup", (e) => {
    if (gy == null) return;
    const dy = e.clientY - gy;
    gy = null;
    if (Math.abs(dy) < 20) return;
    const i = snaps.indexOf(right.getAttribute("data-snap"));
    setSnap(snaps[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)))]);
  });

  leftHead.appendChild(collapseBtn);
  body.appendChild(left);
  body.appendChild(main);
  body.appendChild(right);

  function setInfo(node, emptyText) {
    rightBody.innerHTML = "";
    if (node) {
      rightBody.appendChild(node);
      if (narrow() && right.getAttribute("data-snap") === "peek") setSnap("half");
    } else {
      rightBody.appendChild(el("p", { class: "gp-empty" }, emptyText || ""));
      if (narrow()) setSnap("peek");
    }
  }

  return { left, leftHead, leftBody, main, float, stage, bottom, right, rightBody, setInfo, openLeft, closeLeft, narrow, setSnap };
}
