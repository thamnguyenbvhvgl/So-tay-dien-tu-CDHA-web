// Tìm cấu trúc tại một điểm ảnh (x, y) trên một lát.
// Đường viền: { key, area, c: [[x,y],…], holes?: [[[x,y],…],…] } — tọa độ pixel ảnh.

export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function bboxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  return [x0, y0, x1, y1];
}

// Chuẩn bị một lát: thêm bbox, sắp xếp nhỏ → lớn (cấu trúc nhỏ nằm trên được chọn trước)
export function prepare(slice) {
  const labels = (slice && slice.labels) || [];
  labels.forEach((l) => { l.bb = bboxOf(l.c); });
  labels.sort((a, b) => a.area - b.area);
  return { i: slice ? slice.i : 0, labels };
}

// Trả về danh sách khóa (không trùng) chứa điểm, nhỏ trước
export function hitTest(prepared, x, y) {
  const out = [];
  for (const l of prepared.labels) {
    const b = l.bb;
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (!pointInPoly(x, y, l.c)) continue;
    if (l.holes && l.holes.some((h) => pointInPoly(x, y, h))) continue;
    if (!out.includes(l.key)) out.push(l.key);
  }
  return out;
}
