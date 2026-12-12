// Tìm cấu trúc theo tên VI, EN, Latin, tên đồng nghĩa (không dấu).
// Khớp đầu từ trước, rồi khớp chứa; tối đa 10 gợi ý.
// Kết quả: { key, score, where: { systems: [...], cases: [...] } }
import { normalize } from "./normalize.js";

let INDEX = [];   // [{ key, texts: [chuỗi đã chuẩn hóa] }]
let WHERE = {};   // key → { systems: Set, cases: Set }

// Gọi addWhere() cho mọi cấu trúc trước, rồi buildIndex(): chỉ cấu trúc có mặt
// trên mô hình hoặc trên một ca mới được đưa vào chỉ mục.
export function buildIndex(terms) {
  INDEX = Object.keys(terms)
    .filter((k) => WHERE[k])
    .map((k) => {
      const d = terms[k];
      const texts = [d.vi, d.en, d.la].concat(d.a || []).filter(Boolean).map(normalize);
      return { key: k, texts };
    });
}

export function addWhere(key, kind, id) {
  if (!WHERE[key]) WHERE[key] = { systems: new Set(), cases: new Set() };
  WHERE[key][kind].add(id);
}

export const whereOf = (key) => WHERE[key] || { systems: new Set(), cases: new Set() };

function scoreText(text, q, words) {
  if (text === q) return 100;
  if (text.startsWith(q)) return 80 - Math.min(20, text.length - q.length) / 2;
  // mọi từ của truy vấn đều là đầu một từ trong chuỗi
  const tw = text.split(" ");
  if (words.every((w) => tw.some((x) => x.startsWith(w)))) return 60 - tw.length / 2;
  if (text.includes(q)) return 40 - text.length / 20;
  return 0;
}

export function search(query, { limit = 10, filter } = {}) {
  const q = normalize(query);
  if (!q) return [];
  const words = q.split(" ");
  const out = [];
  for (const it of INDEX) {
    if (filter && !filter(it.key)) continue;
    let best = 0;
    for (const tx of it.texts) {
      const s = scoreText(tx, q, words);
      if (s > best) best = s;
    }
    if (best > 0) out.push({ key: it.key, score: best, where: whereOf(it.key) });
  }
  out.sort((a, b) => b.score - a.score || a.key.length - b.key.length);
  return out.slice(0, limit);
}
