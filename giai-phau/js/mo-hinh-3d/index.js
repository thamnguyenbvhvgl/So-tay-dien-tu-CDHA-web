// Tab "Mô hình 3D": mô hình Z-Anatomy (xương, động mạch, tĩnh mạch, thần kinh).
// URL: #/3d?he=skeleton,arteries&scene=nguc&sel=<khóa>
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { t, term, label, onModeChange, getMode } from "../chung/i18n.js";
import { VERSION } from "../cau-hinh.js";
import { on, writeHash } from "../chung/state.js";
import { logView } from "../chung/bridge.js";
import { whereOf } from "../chung/search.js";
import { el, infoCard, searchBox, langSwitch, toast, announce, tour, isCoarse, isNarrow } from "../chung/ui.js";
import { shell } from "../chung/shell.js";
import { normalize } from "../chung/normalize.js";

// GLB đã tải giữ lại giữa các lần chuyển tab
const GLB = new Map(); // sysId → Promise<THREE.Group>
let dracoLoader = null;
const LS_LABELS = "sotay-gp-nhan3d"; // nhớ lựa chọn bật/tắt nhãn giải phẫu
// Mốc giải phẫu trên từng xương (Z-Anatomy, xem Giai_phau/tools/model3d/export_landmarks.py):
// { n: { tên EN: tên VI }, h: { tên object: [[tên EN, x, y, z], ...] } }, tải khi cần.
let LM = null, lmP = null;
function loadLandmarks() {
  if (!lmP) {
    lmP = fetch("data/landmarks.json?v=" + VERSION).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { LM = d && d.h ? d : { n: {}, h: {} }; return LM; });
  }
  return lmP;
}
const lmName = (en) => {
  const vi = (LM && LM.n[en]) || en, m = getMode();
  return m === "en" ? en : m === "envi" && vi !== en ? vi + " · " + en : vi;
};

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
    lm: "",              // mốc giải phẫu đang tô sáng (tên EN)
    labels: (() => { try { return localStorage.getItem(LS_LABELS) === "1"; } catch (e) { return false; } })(),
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
      // di chuột: ngả xanh lam để tách khỏi màu ngà của xương và màu các hệ khác
      hover: new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color("#6fb3ff"), 0.55), roughness: 0.5, emissive: "#0d2a4d" }),
    };
  });
  const selMat = new THREE.MeshStandardMaterial({ color: "#00c2a8", emissive: "#00594d", roughness: 0.45 });
  // đang chọn + xem mốc: vẫn nổi màu xanh ngọc nhưng phát sáng ít để còn thấy đổ bóng gờ, củ, hố
  const selLmMat = new THREE.MeshStandardMaterial({ color: "#5fe3d0", emissive: "#00332c", roughness: 0.6 });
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
    queueLabels(true);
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
      if (!lastCam.equals(camera.matrixWorld)) { lastCam.copy(camera.matrixWorld); queueLabels(true); }
    }
  };
  const lastCam = new THREE.Matrix4();
  raf = requestAnimationFrame(loop);

  // ----- hiển thị -----
  const inScene = (g) => st.scene === "toan_than" || g.r === st.scene;
  function applyVisibility() {
    // đang xem mốc giải phẫu của xương đã chọn: dùng màu chọn dịu hơn để vẫn thấy rõ gờ, củ, hố
    const lmView = st.labels && !!landmarksOf(st.sel);
    MESHES.forEach((list, k) => list.forEach((m) => {
      const g = m.userData.gp;
      m.visible = st.he.has(g.sys) && inScene(g) && !st.hidden.has(k);
      m.material = k === st.sel ? (lmView ? selLmMat : selMat) : st.faded.has(k) ? MAT[g.sys].fade : m === hoverMesh ? MAT[g.sys].hover : MAT[g.sys].base;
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
    // chỉ sắp lại nhãn khi tập cấu trúc đang thấy đổi (không phải khi rê chuột)
    const sig = [...st.he].join() + "|" + st.scene + "|" + [...st.hidden].length + "|" + [...st.faded].join() + "|" + st.sel + "|" + MESHES.size + "|" + lmView;
    if (sig !== visSig) { visSig = sig; queueLabels(false); }
  }
  let visSig = "";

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

  // ----- nhãn giải phẫu trên mô hình -----
  // Khi camera dừng, vẽ một lượt ẩn "mã màu" (mỗi cấu trúc một màu) vào bộ đệm nhỏ rồi đọc điểm ảnh:
  // biết chính xác phần nào của từng cấu trúc đang thấy được (không bị che), rộng bao nhiêu.
  // Nhãn đặt lên phần thấy được, ưu tiên cấu trúc đang chọn rồi cấu trúc chiếm diện tích lớn, không đè nhau.
  // Khi đang xoay/phóng to, nhãn ẩn tạm và được sắp lại lúc camera dừng.
  const labelLayer = el("div", { class: "gp-labels3d", hidden: true });
  ui.stage.appendChild(labelLayer);
  const LBL_EL = new Map(); // khóa → phần tử nhãn (dùng lại)
  const ID_OF = new Map();  // khóa → mã số (1…)
  const KEY_OF = [""];      // mã số → khóa
  const ID_MAT = [];        // mã số → vật liệu mã màu
  let idRT = null;
  const measure = document.createElement("canvas").getContext("2d");
  let lblTimer = 0;
  const lmRay = new THREE.Raycaster(); // kiểm tra mốc giải phẫu có bị che không
  // tấm thông tin (điện thoại) đổi nấc → sắp lại nhãn khi trượt xong
  ui.right.addEventListener("transitionend", (e) => { if (e.target === ui.right) queueLabels(false); });
  const snapObs = new MutationObserver(() => queueLabels(true));
  snapObs.observe(ui.right, { attributes: true, attributeFilter: ["data-snap"] });
  loadLandmarks().then(() => { if (!disposed && MESHES.size) { applyVisibility(); renderInfo(); queueLabels(false); } });

  function idMat(k) {
    let i = ID_OF.get(k);
    if (!i) {
      i = KEY_OF.length; KEY_OF.push(k); ID_OF.set(k, i);
      ID_MAT[i] = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB((i & 255) / 255, ((i >> 8) & 255) / 255, ((i >> 16) & 255) / 255, THREE.LinearSRGBColorSpace),
      });
    }
    return ID_MAT[i];
  }

  // lượt vẽ mã màu → mảng RGBA (gốc ở góc dưới trái)
  function idPass(w, h) {
    if (!idRT || idRT.width !== w || idRT.height !== h) { if (idRT) idRT.dispose(); idRT = new THREE.WebGLRenderTarget(w, h); }
    const saved = [];
    MESHES.forEach((list, k) => list.forEach((m) => {
      saved.push([m, m.material, m.visible]);
      if (st.faded.has(k)) m.visible = false; // cấu trúc làm mờ không che cấu trúc phía sau
      m.material = idMat(k);
    }));
    ghosts.forEach((g) => { g.visible = false; });
    const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(idRT);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(cc, ca);
    saved.forEach(([m, mat, v]) => { m.material = mat; m.visible = v; });
    ghosts.forEach((g) => { g.visible = true; });
    const buf = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(idRT, 0, 0, w, h, buf);
    return buf;
  }

  // moving = true: camera đang đổi → ẩn tạm, đợi dừng hẳn mới sắp lại
  function queueLabels(moving) {
    if (!st.labels) return;
    if (moving) labelLayer.classList.add("moving");
    clearTimeout(lblTimer);
    lblTimer = setTimeout(layoutLabels, moving ? 220 : 30);
  }

  function layoutLabels() {
    clearTimeout(lblTimer);
    labelLayer.classList.remove("moving");
    labelLayer.hidden = !st.labels;
    if (!st.labels || disposed) return;
    if (!MESHES.size) { LBL_EL.forEach((e) => e.remove()); return; }
    scene.updateMatrixWorld();
    const W = ui.stage.clientWidth, H = ui.stage.clientHeight;
    const font = getComputedStyle(labelLayer).font;
    if (font) measure.font = font;

    // đọc bộ đệm mã màu ở nửa độ phân giải
    MESHES.forEach((list, k) => idMat(k));
    const w = Math.max(1, Math.round(W / 2)), h = Math.max(1, Math.round(H / 2));
    const buf = idPass(w, h);
    const n = KEY_OF.length;
    const cnt = new Uint32Array(n), sx = new Float64Array(n), sy = new Float64Array(n);
    for (let i = 0, p = 0; i < buf.length; i += 4, p++) {
      const id = buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16);
      if (!id || id >= n) continue;
      cnt[id]++; sx[id] += p % w; sy[id] += (p / w) | 0;
    }
    const MIN = 3;       // ≈ 12 px² trên màn hình: gần như mọi cấu trúc thấy được đều có nhãn
    const MIN_INLINE = 40; // ≈ 160 px²: đủ rộng để đặt nhãn ngay cạnh; nhỏ hơn → nhãn ra mép, có đường kẻ
    for (let id = 1; id < n; id++) if (cnt[id] >= MIN) { sx[id] /= cnt[id]; sy[id] /= cnt[id]; }
    // điểm neo = điểm ảnh thấy được của cấu trúc gần trọng tâm phần thấy được nhất
    const bd = new Float64Array(n).fill(Infinity), bp = new Int32Array(n);
    for (let i = 0, p = 0; i < buf.length; i += 4, p++) {
      const id = buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16);
      if (!id || id >= n || cnt[id] < MIN) continue;
      const dx = (p % w) - sx[id], dy = ((p / w) | 0) - sy[id], d = dx * dx + dy * dy;
      if (d < bd[id]) { bd[id] = d; bp[id] = p; }
    }
    const cand = [];
    for (let id = 1; id < n; id++) {
      if (cnt[id] < MIN) continue;
      const k = KEY_OF[id];
      if (st.faded.has(k) && k !== st.sel) continue;
      const p = bp[id];
      cand.push({ k, x: ((p % w) + 0.5) * (W / w), y: (h - ((p / w) | 0) - 0.5) * (H / h), a: cnt[id], sel: k === st.sel });
    }
    // cấu trúc đang chọn bị che hết vẫn có nhãn (đã hiện xuyên): đặt ở tâm khối bao
    if (st.sel && MESHES.has(st.sel) && !cand.some((c) => c.sel) && MESHES.get(st.sel).some((m) => m.visible)) {
      const v = visibleBox(st.sel).getCenter(new THREE.Vector3()).project(camera);
      if (Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z <= 1) cand.push({ k: st.sel, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, a: 0, sel: true });
    }
    // Đang chọn một xương có mốc giải phẫu → chỉ hiện các mốc của xương đó (mốc ở mặt khuất bị ẩn).
    const lms = selLandmarks();
    if (lms) {
      cand.length = 0;
      const selColor = SYS_BY[MESHES.get(st.sel)[0].userData.gp.sys].color;
      const occ = [];
      MESHES.forEach((list, k) => { if (!st.faded.has(k)) list.forEach((m) => { if (m.visible) occ.push(m); }); });
      const cp = camera.getWorldPosition(new THREE.Vector3());
      const pt = new THREE.Vector3(), dir = new THREE.Vector3();
      lms.forEach(([en, x, y, z]) => {
        pt.set(x, y, z);
        const v = pt.clone().project(camera);
        if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1) return;
        const dist = dir.subVectors(pt, cp).length();
        lmRay.set(cp, dir.normalize());
        lmRay.far = dist + 1;
        const hit = lmRay.intersectObjects(occ, false)[0];
        if (hit && hit.distance < dist - 0.006) return; // bị che (mặt sau xương / cấu trúc khác)
        cand.push({ k: "lm:" + en, en, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, a: MIN_INLINE, sel: st.lm === en, color: selColor, txt: lmName(en) });
      });
    }
    cand.sort((a, b) => (b.sel - a.sel) || (b.a - a.a));

    // Hai cách đặt nhãn:
    //  1) ngay cạnh cấu trúc (cấu trúc đủ rộng, còn chỗ trống);
    //  2) cột nhãn ở mép trái/phải kiểu atlas, có đường kẻ chỉ vào cấu trúc (mọi nhãn còn lại).
    const narrow = isNarrow();
    const ROW = narrow ? 17 : 19;                                  // khoảng cách dòng trong cột nhãn
    const COLW = Math.round(narrow ? Math.min(118, W * 0.3) : Math.min(230, W * 0.2)); // bề rộng tối đa cột nhãn
    const PAD = 14;                                                // đệm trong ô chữ (2 × 6px + viền)
    // chừa chỗ thanh nổi phía trên và nút hướng nhìn, gợi ý phía dưới
    const sr = ui.stage.getBoundingClientRect();
    // (trên điện thoại tấm thông tin trượt lên che phần dưới khung xem: cũng phải tránh)
    const ui0 = [ui.float, ...ui.bottom.children, ui.right].map((e) => e.getBoundingClientRect()).filter((b) => b.width)
      .map((b) => ({ x0: b.left - sr.left - 4, y0: b.top - sr.top - 4, x1: b.right - sr.left + 4, y1: b.bottom - sr.top + 4 }))
      .filter((q) => q.x0 < W && q.x1 > 0 && q.y0 < H && q.y1 > 0);
    const inUi = (x, y) => ui0.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1);
    const cols = { l: { x0: 0, x1: COLW + 8 }, r: { x0: W - COLW - 8, x1: W } };
    const placed = ui0.concat([
      { x0: cols.l.x0, y0: 0, x1: cols.l.x1, y1: H },
      { x0: cols.r.x0, y0: 0, x1: cols.r.x1, y1: H },
    ]);
    const hit = (r) => placed.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0);
    const show = [], rest = [];
    for (const c of cand) {
      if (inUi(c.x, c.y)) continue; // điểm neo nằm dưới thanh công cụ
      const txt = c.txt || label(c.k);
      const tw = measure.measureText(txt).width;
      const w = tw + 32;
      const right = { x0: c.x - 6, y0: c.y - 11, x1: c.x + w, y1: c.y + 11 };
      const left = { x0: c.x - w, y0: c.y - 11, x1: c.x + 6, y1: c.y + 11 };
      let r = null, isLeft = false;
      if (c.a >= MIN_INLINE || c.sel) {
        if (!hit(right)) r = right;
        else if (!hit(left)) { r = left; isLeft = true; }
      }
      if (!r) { rest.push({ ...c, txt, tw }); continue; }
      placed.push(r);
      show.push({ ...c, txt, mode: isLeft ? "l" : "r" });
    }

    // ô trống trong mỗi cột (tránh thanh công cụ)
    const slotsOf = (col) => {
      const out = [];
      for (let y = 8 + ROW / 2; y <= H - 8 - ROW / 2; y += ROW) {
        const box = { x0: col.x0, y0: y - ROW / 2, x1: col.x1, y1: y + ROW / 2 };
        if (!ui0.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0)) out.push(y);
      }
      return out;
    };
    const slots = { l: slotsOf(cols.l), r: slotsOf(cols.r) };
    const side = { l: [], r: [] };
    // cấu trúc đã chọn và cấu trúc lớn được ưu tiên giữ chỗ khi cột đầy;
    // chỉ cấu trúc gần giữa mới được chuyển sang cột bên kia (tránh đường kẻ cắt chéo qua mô hình)
    rest.forEach((c) => {
      const pref = c.x < W / 2 ? "l" : "r", other = pref === "l" ? "r" : "l";
      if (side[pref].length < slots[pref].length) side[pref].push(c);
      else if ((c.sel || Math.abs(c.x - W / 2) < W * 0.04) && side[other].length < slots[other].length) side[other].push(c);
      else if (c.sel) { side[pref].pop(); side[pref].push(c); }
    });
    const dropped = rest.length - side.l.length - side.r.length;
    ["l", "r"].forEach((s) => {
      const list = side[s].sort((a, b) => a.y - b.y), sl = slots[s], n = list.length, m = sl.length;
      let prev = -1;
      list.forEach((c, i) => {
        // ô gần điểm neo nhất, giữ thứ tự trên–dưới và chừa đủ ô cho các nhãn sau
        let j = 0, best = Infinity;
        for (let q = prev + 1; q <= m - (n - i); q++) { const d = Math.abs(sl[q] - c.y); if (d < best) { best = d; j = q; } else if (sl[q] > c.y) break; }
        prev = j;
        show.push({ ...c, mode: "m" + s, ly: sl[j] });
      });
    });

    // đường kẻ
    let svg = labelLayer.querySelector("svg.gp-lead");
    if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "gp-lead"); labelLayer.prepend(svg); }
    svg.setAttribute("width", W); svg.setAttribute("height", H);
    let lines = "", dots = "";
    const keep = new Set();
    show.forEach((c) => {
      keep.add(c.k);
      let e = LBL_EL.get(c.k);
      const color = c.color || SYS_BY[MESHES.get(c.k)[0].userData.gp.sys].color;
      if (!e) {
        e = el("div", { class: "gp-l3" + (c.en ? " lm" : ""), role: "button", tabindex: "-1", onclick: () => (c.en ? pickLandmark(c.en) : selectKey(c.k)) },
          el("i", { style: "background:" + color }), el("span"));
        LBL_EL.set(c.k, e);
      }
      e.lastChild.textContent = c.txt;
      e.title = c.txt;
      e.classList.toggle("on", c.sel);
      const m = c.mode[0] === "m";
      e.classList.toggle("m", m);
      e.classList.toggle("l", c.mode === "l" || c.mode === "mr");
      e.lastChild.style.maxWidth = m ? COLW + "px" : "";
      if (!m) {
        e.style.transform = "translate(" + c.x.toFixed(1) + "px," + c.y.toFixed(1) + "px) translate(" + (c.mode === "l" ? "calc(-100% + 5px)" : "-5px") + ",-50%)";
      } else {
        const bw = Math.min(c.tw + PAD, COLW);
        const left = c.mode === "ml";
        const lx = left ? 6 : W - 6;
        e.style.transform = "translate(" + lx + "px," + c.ly.toFixed(1) + "px) translate(" + (left ? "0" : "-100%") + ",-50%)";
        // đường kẻ: từ mép ô chữ → khuỷu ngang → điểm neo
        const ex = left ? lx + bw + 2 : lx - bw - 2;
        const kx = left ? ex + 10 : ex - 10;
        const cls = c.sel ? " class=\"on\"" : "";
        lines += "<polyline" + cls + " points=\"" + ex.toFixed(1) + "," + c.ly.toFixed(1) + " " + kx.toFixed(1) + "," + c.ly.toFixed(1) + " " + c.x.toFixed(1) + "," + c.y.toFixed(1) + "\"/>";
        dots += "<circle" + cls + " cx=\"" + c.x.toFixed(1) + "\" cy=\"" + c.y.toFixed(1) + "\" r=\"3\" fill=\"" + color + "\"/>";
      }
      if (!e.parentNode) labelLayer.appendChild(e);
    });
    svg.innerHTML = "<g class=\"halo\">" + lines + "</g><g class=\"ln\">" + lines + "</g><g class=\"dt\">" + dots + "</g>";
    LBL_EL.forEach((e, k) => { if (!keep.has(k)) e.remove(); });
    labelLayer.dataset.count = String(show.length);
    labelLayer.dataset.dropped = String(dropped);
    // báo còn nhãn chưa hiện (cảnh quá nhiều cấu trúc cho một màn hình)
    let more = labelLayer.querySelector(".gp-l3more");
    if (!more) { more = el("div", { class: "gp-l3more" }); labelLayer.appendChild(more); }
    more.hidden = !dropped;
    if (dropped) {
      more.textContent = t("labels.more", { n: dropped });
      const fb = ui0[0];
      more.style.top = ((fb ? fb.y1 : 0) + 6) + "px";
    }
  }

  // mốc giải phẫu của cấu trúc đang chọn (null nếu không có / chưa tải / không thấy)
  function selLandmarks() {
    if (!st.sel || !MESHES.has(st.sel) || !LM) return null;
    const list = MESHES.get(st.sel);
    if (!list.some((m) => m.visible)) return null;
    return LM.h[list[0].userData.gp.name] || null;
  }
  function landmarksOf(k) {
    if (!k || !MESHES.has(k) || !LM) return null;
    return LM.h[MESHES.get(k)[0].userData.gp.name] || null;
  }
  // chọn một mốc trong danh sách / trên mô hình: bật nhãn, tô sáng mốc đó
  function pickLandmark(en) {
    st.lm = st.lm === en ? "" : en;
    if (!st.labels) setLabels(true); else layoutLabels();
    renderInfo();
    if (st.lm) announce(lmName(en));
  }

  function setLabels(on) {
    st.labels = on;
    if (on) loadLandmarks().then(() => { if (!disposed) { applyVisibility(); layoutLabels(); renderInfo(); } });
    try { localStorage.setItem(LS_LABELS, on ? "1" : "0"); } catch (e) { /* bỏ qua */ }
    applyVisibility();
    layoutLabels();
    renderFloat(); renderInfo();
    announce(t(on ? "labels.on" : "labels.off"));
  }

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
  const labelsBtn = el("button", { type: "button", class: "gp-chip", onclick: () => setLabels(!st.labels) });
  const showAllBtn = el("button", { type: "button", class: "gp-chip gp-chip-alert", onclick: () => { showAll(); fitAll(); } }, "⟲ " + t("action.showAll"));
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
  ui.float.append(crumb, el("span", { class: "sep" }), showAllBtn, overlayBox, labelsBtn, menu);

  function renderFloat() {
    crumb.innerHTML = "";
    crumb.append(el("small", null, t("scene.label")),
      el("b", null, [...st.he].map((s) => t("system." + s)).join(" + ") + " · " + t("region." + st.scene)));
    overlayBox.innerHTML = "";
    SYS.filter((s) => !st.he.has(s.id)).forEach((s) => overlayBox.appendChild(el("button", {
      type: "button", class: "gp-chip", title: t("system.add", { name: t("system." + s.id) }), onclick: () => toggleSystem(s.id),
    }, el("i", { class: "dot", style: "background:" + s.color }), "+ " + t("system." + s.id))));
    labelsBtn.className = "gp-chip" + (st.labels ? " on" : "");
    labelsBtn.setAttribute("aria-pressed", String(st.labels));
    labelsBtn.title = t(st.labels ? "action.labelsOff" : "action.labelsOn") + " (L)";
    labelsBtn.textContent = (st.labels ? "✓ " : "") + t("labels.chip");
    showAllBtn.hidden = !st.hidden.size && !st.faded.size;
  }

  // ----- đáy: hướng nhìn + gợi ý -----
  const views = el("div", { class: "gp-views", role: "group", "aria-label": t("scene.label") },
    ["front", "back", "left", "right"].map((v) => el("button", { type: "button", onclick: () => fitAll(DIRS[v]) }, t("view." + v))),
    el("button", { type: "button", onclick: () => { showAll(); fitAll(DIRS.front); } }, "⟲ " + t("view.reset")));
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
        { label: t(st.labels ? "action.labelsOff" : "action.labelsOn"), pressed: st.labels, onClick: () => setLabels(!st.labels) },
        isIsolated(k)
          ? { label: t("action.unisolate"), pressed: true, onClick: () => { showAll(); fitAll(); } }
          : { label: t("action.isolate"), onClick: () => isolate(k) },
        { label: t("action.fade"), pressed: st.faded.has(k), onClick: () => { st.faded.has(k) ? st.faded.delete(k) : st.faded.add(k); applyVisibility(); renderFloat(); renderInfo(); } },
      ],
      links: cases.length ? [{ label: t("action.viewOnSlices"), onClick: () => { location.hash = "#/anh?case=" + encodeURIComponent(cases[0]) + "&sel=" + encodeURIComponent(k); } }] : [],
    });
    const lms = landmarksOf(k);
    if (lms) {
      const items = lms.map((r) => r[0]).sort((a, b) => lmName(a).localeCompare(lmName(b), "vi"));
      const sec = el("div", { class: "gp-lm" },
        el("div", { class: "gp-sec-title" }, t("landmarks.title", { n: items.length })),
        st.labels ? null : el("p", { class: "gp-lm-hint" }, t("landmarks.hint")),
        el("ul", { class: "gp-lm-list" }, items.map((en) => el("li", null,
          el("button", { type: "button", class: "gp-lm-item" + (st.lm === en ? " on" : ""), "aria-pressed": String(st.lm === en), onclick: () => pickLandmark(en) },
            el("span", { class: "nm" }, lmName(en)),
            getMode() === "vi" && LM.n[en] !== en ? el("span", { class: "sb", lang: "en" }, en) : null)))));
      card.appendChild(sec);
    }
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
    if (k !== st.sel) st.lm = "";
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

  // đang cô lập k: mọi cấu trúc khác đều bị ẩn
  function isIsolated(k) {
    if (!k || st.hidden.has(k) || MESHES.size < 2) return false;
    for (const kk of MESHES.keys()) if (kk !== k && !st.hidden.has(kk)) return false;
    return true;
  }

  function isolate(k) {
    MESHES.forEach((list, kk) => { if (kk !== k) st.hidden.add(kk); });
    st.hidden.delete(k);
    applyVisibility(); renderFloat(); renderInfo();
    toast(t("isolate.toast"), 5000);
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
    else if ((k === "i" || k === "I") && st.sel) { if (isIsolated(st.sel)) { showAll(); fitAll(); } else isolate(st.sel); }
    else if (k === "l" || k === "L") setLabels(!st.labels);
    else if (k === "r" || k === "R") { showAll(); fitAll(DIRS.front); }
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  // ----- đổi ngôn ngữ -----
  offs.push(on("lang", () => { renderLeft(); renderFloat(); renderInfo(); layoutLabels(); }));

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
      clearTimeout(lblTimer);
      ro.disconnect();
      snapObs.disconnect();
      document.removeEventListener("keydown", onKey);
      offs.forEach((f) => f());
      controls.dispose();
      // giữ hình học trong bộ nhớ đệm GLB; chỉ gỡ khỏi cảnh và giải phóng renderer
      Object.values(ROOTS).forEach((r) => scene.remove(r));
      Object.values(MAT).forEach((m) => { m.base.dispose(); m.fade.dispose(); m.hover.dispose(); });
      ID_MAT.forEach((m) => m && m.dispose());
      if (idRT) idRT.dispose();
      selMat.dispose(); selLmMat.dispose();
      ghosts.forEach((g) => g.removeFromParent());
      ghostMat.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
