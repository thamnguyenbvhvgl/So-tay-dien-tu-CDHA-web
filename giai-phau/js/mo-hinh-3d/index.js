// Tab "Mô hình 3D": mô hình Z-Anatomy (xương, động mạch, tĩnh mạch, thần kinh).
// URL: #/3d?he=skeleton,arteries&scene=nguc&sel=<khóa>
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { t, term, label, onModeChange } from "../chung/i18n.js";
import { on, writeHash } from "../chung/state.js";
import { logView } from "../chung/bridge.js";
import { whereOf } from "../chung/search.js";
import { el, infoCard, searchBox, langSwitch, toast, announce, tour, isCoarse, isNarrow } from "../chung/ui.js";
import { shell } from "../chung/shell.js";
import { normalize } from "../chung/normalize.js";

// GLB đã tải giữ lại giữa các lần chuyển tab
const GLB = new Map(); // sysId → Promise<THREE.Group>
let dracoLoader = null;

function loader() {
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath("vendor/three/addons/libs/draco/gltf/");
  }
  const l = new GLTFLoader();
  l.setDRACOLoader(dracoLoader);
  return l;
}

function loadSystem(sys, base, onProgress) {
  if (GLB.has(sys.id)) return GLB.get(sys.id);
  const mobile = isCoarse() && isNarrow();
  const url = base + "models/" + sys.file + (mobile ? "_mobile" : "") + ".glb";
  const p = new Promise((resolve, reject) => {
    loader().load(url, (g) => resolve(g.scene), (ev) => {
      if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
    }, reject);
  });
  GLB.set(sys.id, p);
  p.catch(() => GLB.delete(sys.id));
  return p;
}

export async function mount(body, params, APP) {
  const { models, systems: sysData, scenes, base } = APP.data;
  const SYS = sysData.systems;
  const SYS_BY = Object.fromEntries(SYS.map((s) => [s.id, s]));
  const REGIONS = scenes.regions;

  // tên gốc Z-Anatomy → { k, r, sys }
  const OBJ = new Map();
  Object.keys(models.objects).forEach((sys) => models.objects[sys].forEach((o) => OBJ.set(o.o, { k: o.k, r: o.r, sys })));

  // ----- trạng thái -----
  const st = {
    he: new Set((params.he || "").split(",").filter((x) => SYS_BY[x])),
    scene: REGIONS.includes(params.scene) ? params.scene : "toan_than",
    sel: params.sel || "",
    hidden: new Set(),   // khóa bị ẩn
    faded: new Set(),    // khóa bị làm mờ
    layers: false,
  };
  if (!st.he.size) SYS.filter((s) => s.defaultOn).forEach((s) => st.he.add(s.id));
  // chọn sẵn một cấu trúc: bật hệ chứa nó
  if (st.sel) whereOf(st.sel).systems.forEach((s) => st.he.add(s));

  const ui = shell(body, { stageClass: "d3" });
  const offs = [];
  let disposed = false;
  let hoverMesh = null;

  // ----- WebGL -----
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !isCoarse(), alpha: true, powerPreference: "high-performance" });
  } catch (e) {
    ui.stage.appendChild(el("div", { class: "gp-overlay" }, el("div", { class: "box" }, t("error.webgl"))));
    return { unmount() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCoarse() ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  ui.stage.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 50);
  camera.position.set(0, 1, 4.5);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(1, 1.5, 2);
  camera.add(key);
  scene.add(camera);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = true;
  controls.target.set(0, 1, 0);
  controls.minDistance = 0.05;
  controls.maxDistance = 8;

  // vật liệu dùng chung: mỗi hệ một bộ (thường / mờ / di chuột), một vật liệu "đang chọn"
  const MAT = {};
  SYS.forEach((s) => {
    const c = new THREE.Color(s.color);
    MAT[s.id] = {
      base: new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, metalness: 0.0 }),
      fade: new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, transparent: true, opacity: 0.18, depthWrite: false }),
      hover: new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color("#ffffff"), 0.45), roughness: 0.5, emissive: 0x222222 }),
    };
  });
  const selMat = new THREE.MeshStandardMaterial({ color: "#00c2a8", emissive: "#00594d", roughness: 0.45 });
  // lớp "nhìn xuyên": cấu trúc đang chọn luôn thấy mờ qua các cấu trúc che phía trước
  const ghostMat = new THREE.MeshBasicMaterial({ color: "#00c2a8", transparent: true, opacity: 0.35, depthTest: false, depthWrite: false });
  let ghosts = [];

  // khóa → [mesh]; mesh.userData.gp = { k, r, sys, name }
  const MESHES = new Map();
  const ROOTS = {};       // sysId → Group đã thêm vào cảnh
  const loading = {};     // sysId → tỉ lệ đang tải

  let needRender = true;
  const requestRender = () => { needRender = true; };
  controls.addEventListener("change", requestRender);

  // ----- kích thước -----
  const resize = () => {
    const w = ui.stage.clientWidth || 1, h = ui.stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(ui.stage);

  let raf = 0;
  let anim = null;
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    if (anim) {
      const k = Math.min(1, (now - anim.t0) / anim.ms);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      camera.position.lerpVectors(anim.p0, anim.p1, e);
      controls.target.lerpVectors(anim.c0, anim.c1, e);
      if (k >= 1) anim = null;
      needRender = true;
    }
    if (controls.update()) needRender = true;
    if (needRender) {
      needRender = false;
      renderer.render(scene, camera);
    }
  };
  raf = requestAnimationFrame(loop);

  // ----- hiển thị -----
  const inScene = (g) => st.scene === "toan_than" || g.r === st.scene;
  function applyVisibility() {
    MESHES.forEach((list, k) => list.forEach((m) => {
      const g = m.userData.gp;
      m.visible = st.he.has(g.sys) && inScene(g) && !st.hidden.has(k);
      m.material = k === st.sel ? selMat : st.faded.has(k) ? MAT[g.sys].fade : m === hoverMesh ? MAT[g.sys].hover : MAT[g.sys].base;
      m.renderOrder = st.faded.has(k) ? 1 : 0;
    }));
    SYS.forEach((s) => { if (ROOTS[s.id]) ROOTS[s.id].visible = st.he.has(s.id); });
    ghosts.forEach((g) => g.removeFromParent());
    ghosts = [];
    (MESHES.get(st.sel) || []).forEach((m) => {
      if (!m.visible) return;
      const g = new THREE.Mesh(m.geometry, ghostMat);
      g.renderOrder = 999;
      g.raycast = () => {};
      m.add(g);
      ghosts.push(g);
    });
    requestRender();
  }

  function visibleBox(onlyKey) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    MESHES.forEach((list, k) => {
      if (onlyKey && k !== onlyKey) return;
      list.forEach((m) => {
        if (!m.visible && !onlyKey) return;
        m.geometry.boundingBox || m.geometry.computeBoundingBox();
        tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        box.union(tmp);
      });
    });
    return box;
  }

  // hướng nhìn: trước = +Z (mặt người bệnh), trái người bệnh = +X
  const DIRS = {
    front: new THREE.Vector3(0, 0, 1), back: new THREE.Vector3(0, 0, -1),
    left: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(-1, 0, 0),
  };
  function fly(box, dir, ms = 600, minDist = 0) {
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const hh = Math.max(size.y / 2, 0.02);
    const hw = Math.max(size.x, size.z) / 2;
    // chừa chỗ cho thanh nổi phía trên và nút hướng nhìn phía dưới
    const dist = Math.max(hh / tan, hw / (tan * camera.aspect)) * 1.22 + Math.max(size.x, size.z) / 2;
    const distF = Math.max(dist, minDist);
    const d = (dir || camera.position.clone().sub(controls.target).normalize()).clone().normalize();
    const p1 = c.clone().add(d.multiplyScalar(distF));
    anim = { t0: performance.now(), ms: matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : ms,
      p0: camera.position.clone(), p1, c0: controls.target.clone(), c1: c };
  }
  const fitAll = (dir, ms) => { scene.updateMatrixWorld(); fly(visibleBox(), dir || DIRS.front, ms); };

  // ----- tải hệ -----
  async function ensureSystem(id) {
    if (ROOTS[id]) return;
    const s = SYS_BY[id];
    loading[id] = 0;
    renderChips();
    try {
      const root = await loadSystem(s, base, (p) => { loading[id] = p; updateLoadMsg(); });
      if (disposed) return;
      if (!ROOTS[id]) {
        ROOTS[id] = root;
        root.traverse((o) => {
          if (!o.isMesh) return;
          // tìm tổ tiên gần nhất có tên trong models.json
          let n = o, info = null, nm = "";
          while (n) {
            nm = (n.userData && n.userData.name) || n.name;
            if (OBJ.has(nm)) { info = OBJ.get(nm); break; }
            n = n.parent;
          }
          if (!info || !info.k) { o.visible = false; o.userData.gp = null; return; }
          o.userData.gp = { k: info.k, r: info.r, sys: id, name: nm };
          if (!MESHES.has(info.k)) MESHES.set(info.k, []);
          MESHES.get(info.k).push(o);
          o.geometry.computeBoundingSphere();
        });
        scene.add(root);
      }
    } catch (e) {
      console.error(e);
      toast(t("error.load", { what: t("system." + id) }));
      st.he.delete(id);
    } finally {
      delete loading[id];
      updateLoadMsg();
      renderChips();
    }
  }

  const loadMsg = el("div", { class: "gp-overlay", hidden: true }, el("div", { class: "box" }));
  ui.stage.appendChild(loadMsg);
  function updateLoadMsg() {
    const ids = Object.keys(loading);
    loadMsg.hidden = !ids.length || MESHES.size > 0;
    if (!ids.length) return;
    const pct = Math.round((ids.reduce((a, k) => a + loading[k], 0) / ids.length) * 100);
    loadMsg.firstChild.textContent = t("loading", { what: ids.map((k) => t("system." + k)).join(", "), pct });
  }

  // ----- bảng trái -----
  const search = searchBox({
    placeholder: t("search.placeholder3d"),
    filter: (k) => whereOf(k).systems.size > 0,
    describe: (r) => [...r.where.systems].map((s) => t("system." + s)).join(", "),
    extra: (q) => {
      const nq = normalize(q);
      return REGIONS.filter((r) => normalize(t("region." + r)).includes(nq)).map((r) => ({
        label: t("region." + r), sub: t("search.scene"), onPick: () => setScene(r),
      }));
    },
    onPick: (k) => selectKey(k, { focus: true }),
  });
  ui.leftHead.insertBefore(search, ui.leftHead.firstChild);

  const chipsBox = el("div", { class: "gp-chips" });
  const treeBox = el("div", { class: "gp-tree", role: "list" });
  const layersBtn = el("button", { type: "button", class: "gp-layers-btn", onclick: () => { st.layers = !st.layers; renderLeft(); } });
  const layersBox = el("div", { class: "gp-list" });
  const filterIn = el("input", { type: "search", class: "gp-in", placeholder: t("panel3d.filter"), "aria-label": t("panel3d.filter") });
  filterIn.addEventListener("input", () => renderLayers());
  filterIn.addEventListener("keydown", (e) => e.stopPropagation());

  function renderChips() {
    chipsBox.innerHTML = "";
    SYS.forEach((s) => {
      const on = st.he.has(s.id);
      const busy = loading[s.id] != null;
      chipsBox.appendChild(el("button", {
        type: "button", class: "gp-chip" + (on ? " on" : ""), "aria-pressed": String(on),
        title: t(on ? "system.remove" : "system.add", { name: t("system." + s.id) }),
        onclick: () => toggleSystem(s.id),
      }, busy ? el("i", { class: "ring", "aria-hidden": "true" }) : el("i", { class: "dot", style: "background:" + s.color }),
      t("system." + s.id)));
    });
  }

  function countRegion(r) {
    return [...st.he].reduce((a, s) => a + ((scenes.counts[s] || {})[r] || 0), 0);
  }

  function renderTree() {
    treeBox.innerHTML = "";
    REGIONS.forEach((r) => {
      treeBox.appendChild(el("button", {
        type: "button", role: "listitem", class: st.scene === r ? "on" : "", "aria-current": st.scene === r ? "true" : null,
        onclick: () => { setScene(r); ui.closeLeft(); },
      }, el("span", null, t("region." + r)), el("span", { class: "sub" }, String(countRegion(r)))));
    });
  }

  function renderLayers() {
    layersBox.innerHTML = "";
    const q = normalize(filterIn.value);
    const bySys = {};
    MESHES.forEach((list, k) => {
      const g = list[0].userData.gp;
      if (!st.he.has(g.sys) || !inScene(g)) return;
      const nm = label(k);
      if (q && !normalize(nm).includes(q) && !normalize(term(k).en).includes(q)) return;
      (bySys[g.sys] = bySys[g.sys] || []).push([k, nm]);
    });
    let total = 0;
    SYS.forEach((s) => {
      const items = bySys[s.id];
      if (!items) return;
      items.sort((a, b) => a[1].localeCompare(b[1], "vi"));
      total += items.length;
      layersBox.appendChild(el("div", { class: "gp-list-h" }, el("span", null, t("system." + s.id)), el("span", null, String(items.length))));
      items.slice(0, 400).forEach(([k, nm]) => {
        const hid = st.hidden.has(k);
        layersBox.appendChild(el("div", { class: "gp-li" + (k === st.sel ? " on" : "") + (hid ? " hid" : "") },
          el("i", { class: "dot", style: "background:" + s.color }),
          el("span", { class: "nm", role: "button", tabindex: "0", onclick: () => selectKey(k, { focus: true }),
            onkeydown: (e) => { if (e.key === "Enter") selectKey(k, { focus: true }); } }, nm),
          el("button", { type: "button", class: "eye", "aria-label": (hid ? t("action.showAll") : t("action.hide")) + " " + nm,
            "aria-pressed": String(!hid), onclick: () => { hid ? st.hidden.delete(k) : st.hidden.add(k); applyVisibility(); renderLayers(); } },
          hid ? "◌" : "◉")));
      });
    });
    if (!total) layersBox.appendChild(el("p", { class: "gp-empty" }, MESHES.size ? t("search.empty", { q: filterIn.value }) : t("loading.short")));
  }

  function renderLeft() {
    ui.leftBody.innerHTML = "";
    if (st.layers) {
      layersBtn.innerHTML = "";
      layersBtn.append(el("span", null, "‹ " + t("panel3d.layersBack")));
      ui.leftBody.append(layersBtn, filterIn, layersBox);
      renderLayers();
    } else {
      layersBtn.innerHTML = "";
      layersBtn.append(el("span", null, t("panel3d.layers")), el("span", null, "›"));
      ui.leftBody.append(
        el("div", { class: "gp-sec-title" }, t("panel3d.step1")), chipsBox,
        el("div", { class: "gp-sec-title" }, t("panel3d.step2")), treeBox,
        layersBtn,
        el("div", { class: "gp-sec-title" }, t("lang.label")), langSwitch(),
        el("p", null, el("a", { class: "gp-link", href: "nguon.html", target: "_blank", rel: "noopener" }, t("footer.credits") + " ›")));
      renderChips();
      renderTree();
    }
  }

  // ----- thanh nổi -----
  const crumb = el("div", { class: "crumb" });
  const overlayBox = el("div", { style: "display:flex;gap:6px" });
  const showAllBtn = el("button", { type: "button", class: "gp-chip", onclick: showAll }, t("action.showAll"));
  const moreBtn = el("button", { type: "button", class: "gp-icon-btn", "aria-label": t("action.more"), "aria-haspopup": "true" }, "⋯");
  const menu = el("div", { class: "gp-menu" }, moreBtn);
  moreBtn.addEventListener("click", () => {
    const old = menu.querySelector(".gp-menu-pop");
    if (old) { old.remove(); return; }
    const pop = el("div", { class: "gp-menu-pop", role: "menu" },
      el("button", { type: "button", role: "menuitem", onclick: () => { copyLink(); pop.remove(); } }, t("action.copyLink")),
      el("a", { role: "menuitem", href: "nguon.html", target: "_blank", rel: "noopener" }, t("action.credits")));
    menu.appendChild(pop);
    setTimeout(() => document.addEventListener("click", function h(e) { if (!menu.contains(e.target)) { pop.remove(); document.removeEventListener("click", h); } }), 0);
  });
  ui.float.append(crumb, el("span", { class: "sep" }), overlayBox, showAllBtn, menu);

  function renderFloat() {
    crumb.innerHTML = "";
    crumb.append(el("small", null, t("scene.label")),
      el("b", null, [...st.he].map((s) => t("system." + s)).join(" + ") + " · " + t("region." + st.scene)));
    overlayBox.innerHTML = "";
    SYS.filter((s) => !st.he.has(s.id)).forEach((s) => overlayBox.appendChild(el("button", {
      type: "button", class: "gp-chip", title: t("system.add", { name: t("system." + s.id) }), onclick: () => toggleSystem(s.id),
    }, el("i", { class: "dot", style: "background:" + s.color }), "+ " + t("system." + s.id))));
    showAllBtn.hidden = !st.hidden.size && !st.faded.size;
  }

  // ----- đáy: hướng nhìn + gợi ý -----
  const views = el("div", { class: "gp-views", role: "group", "aria-label": t("scene.label") },
    ["front", "back", "left", "right"].map((v) => el("button", { type: "button", onclick: () => fitAll(DIRS[v]) }, t("view." + v))),
    el("button", { type: "button", onclick: () => fitAll(DIRS.front) }, "⟲ " + t("view.reset")));
  const hint = el("div", { class: "gp-hint" }, t(isCoarse() ? "hint.3d.mobile" : "hint.3d"));
  ui.bottom.append(views, hint);

  // ----- thông tin -----
  function renderInfo() {
    if (!st.sel || !MESHES.has(st.sel)) { ui.setInfo(null, t("panel.empty3d")); return; }
    const k = st.sel;
    const g = MESHES.get(k)[0].userData.gp;
    const cases = [...whereOf(k).cases];
    const card = infoCard({
      key: k, color: SYS_BY[g.sys].color, context: { scene: st.scene },
      onClose: () => selectKey(""),
      actions: [
        { label: t("action.hide"), onClick: () => { st.hidden.add(k); selectKey(""); applyVisibility(); renderFloat(); } },
        { label: t("action.isolate"), onClick: () => isolate(k) },
        { label: t("action.fade"), pressed: st.faded.has(k), onClick: () => { st.faded.has(k) ? st.faded.delete(k) : st.faded.add(k); applyVisibility(); renderFloat(); renderInfo(); } },
      ],
      links: cases.length ? [{ label: t("action.viewOnSlices"), onClick: () => { location.hash = "#/anh?case=" + encodeURIComponent(cases[0]) + "&sel=" + encodeURIComponent(k); } }] : [],
    });
    ui.setInfo(card);
  }

  // ----- thao tác -----
  function sync() {
    writeHash("3d", { he: [...st.he].join(","), scene: st.scene === "toan_than" ? "" : st.scene, sel: st.sel });
  }

  async function toggleSystem(id) {
    if (st.he.has(id)) {
      if (st.he.size === 1) return; // luôn giữ ít nhất một hệ
      st.he.delete(id);
    } else {
      st.he.add(id);
    }
    renderChips(); renderTree(); renderFloat();
    if (st.he.has(id)) await ensureSystem(id);
    applyVisibility();
    if (st.layers) renderLayers();
    sync();
    logView("gp-3d-" + [...st.he].sort().join("+"), "3D " + [...st.he].map((s) => t("system." + s)).join("+"));
  }

  function setScene(r) {
    st.scene = r;
    applyVisibility();
    renderTree(); renderFloat();
    if (st.layers) renderLayers();
    fitAll(DIRS.front);
    sync();
    announce(t("region." + r));
  }

  function selectKey(k, { focus } = {}) {
    if (k && !MESHES.has(k)) {
      // chưa tải hệ chứa cấu trúc → bật rồi chọn lại
      const sys = [...whereOf(k).systems][0];
      if (sys && !st.he.has(sys)) { toggleSystem(sys).then(() => selectKey(k, { focus })); return; }
      if (!MESHES.has(k)) return;
    }
    st.sel = k;
    if (k) {
      const g = MESHES.get(k)[0].userData.gp;
      if (!inScene(g)) { st.scene = "toan_than"; renderTree(); renderFloat(); }
      st.hidden.delete(k);
      announce(label(k));
      logView("gp-3d:" + k, label(k));
    }
    applyVisibility();
    renderInfo();
    if (st.layers) renderLayers();
    if (k && focus) { scene.updateMatrixWorld(); fly(visibleBox(k), null, 600, 0.6); }
    sync();
  }

  function isolate(k) {
    MESHES.forEach((list, kk) => { if (kk !== k) st.hidden.add(kk); });
    st.hidden.delete(k);
    applyVisibility(); renderFloat();
    scene.updateMatrixWorld();
    fly(visibleBox(k));
    if (st.layers) renderLayers();
  }

  function showAll() {
    st.hidden.clear(); st.faded.clear();
    applyVisibility(); renderFloat(); renderInfo();
    if (st.layers) renderLayers();
  }

  function copyLink() {
    const url = location.href;
    const done = () => toast(t("action.copied"));
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => toast(url, 6000));
    else toast(url, 6000);
  }

  // ----- chọn bằng chuột / chạm -----
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const tip = el("div", { class: "gp-tooltip", hidden: true });
  ui.stage.appendChild(tip);

  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const objs = [];
    MESHES.forEach((list) => list.forEach((m) => { if (m.visible) objs.push(m); }));
    const hits = ray.intersectObjects(objs, false);
    // ưu tiên cấu trúc không bị làm mờ
    const solid = hits.find((h) => !st.faded.has(h.object.userData.gp.k));
    return (solid || hits[0] || {}).object || null;
  }

  let down = null;
  const cvs = renderer.domElement;
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 5 || e.button === 2) return;
    const m = pick(e);
    selectKey(m ? m.userData.gp.k : "");
  };
  const onDbl = (e) => {
    const m = pick(e);
    if (m) { selectKey(m.userData.gp.k); scene.updateMatrixWorld(); fly(visibleBox(m.userData.gp.k), null, 600, 0.25); }
  };
  let hoverQueued = false;
  let lastMove = null;
  const onMove = (e) => {
    if (isCoarse() || e.buttons) { tip.hidden = true; return; }
    lastMove = e;
    if (hoverQueued) return;
    hoverQueued = true;
    requestAnimationFrame(() => {
      hoverQueued = false;
      if (!lastMove) return;
      const m = pick(lastMove);
      if (m !== hoverMesh) { hoverMesh = m; applyVisibility(); }
      if (m) {
        const r = ui.stage.getBoundingClientRect();
        const tm = term(m.userData.gp.k);
        tip.innerHTML = "";
        tip.append(label(m.userData.gp.k), tm.latin ? el("span", { class: "sb" }, tm.latin) : "");
        tip.style.left = lastMove.clientX - r.left + "px";
        tip.style.top = lastMove.clientY - r.top + "px";
        tip.hidden = false;
        cvs.style.cursor = "pointer";
      } else {
        tip.hidden = true;
        cvs.style.cursor = "";
      }
    });
  };
  const onLeave = () => { lastMove = null; tip.hidden = true; if (hoverMesh) { hoverMesh = null; applyVisibility(); } };
  cvs.addEventListener("pointerdown", onDown);
  cvs.addEventListener("pointerup", onUp);
  cvs.addEventListener("dblclick", onDbl);
  cvs.addEventListener("pointermove", onMove);
  cvs.addEventListener("pointerleave", onLeave);

  // ----- phím tắt -----
  const onKey = (e) => {
    if (e.target.closest && e.target.closest("input,textarea,select")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === "/") { e.preventDefault(); search.focus(); }
    else if (k === "Escape") selectKey("");
    else if (k === "f" || k === "F") { if (st.sel) { scene.updateMatrixWorld(); fly(visibleBox(st.sel)); } else fitAll(); }
    else if ((k === "h" || k === "H") && st.sel) { st.hidden.add(st.sel); selectKey(""); renderFloat(); }
    else if ((k === "i" || k === "I") && st.sel) isolate(st.sel);
    else if (k === "r" || k === "R") { showAll(); fitAll(DIRS.front); }
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  // ----- đổi ngôn ngữ -----
  offs.push(on("lang", () => { renderLeft(); renderFloat(); renderInfo(); }));

  // ----- khởi động -----
  renderLeft();
  renderFloat();
  renderInfo();
  resize();
  await Promise.all([...st.he].map(ensureSystem));
  if (disposed) return { unmount() {} };
  applyVisibility();
  renderLeft();
  if (st.sel && MESHES.has(st.sel)) selectKey(st.sel, { focus: true });
  else { if (st.sel) st.sel = ""; fitAll(DIRS.front, 1); renderInfo(); }
  sync();
  logView("gp-3d", "Mô hình 3D");
  tour("3d", [t("tour.1"), t("tour.2"), t("tour.3")], ui.stage);

  return {
    unmount() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("keydown", onKey);
      offs.forEach((f) => f());
      controls.dispose();
      // giữ hình học trong bộ nhớ đệm GLB; chỉ gỡ khỏi cảnh và giải phóng renderer
      Object.values(ROOTS).forEach((r) => scene.remove(r));
      Object.values(MAT).forEach((m) => { m.base.dispose(); m.fade.dispose(); m.hover.dispose(); });
      selMat.dispose();
      ghosts.forEach((g) => g.removeFromParent());
      ghostMat.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
