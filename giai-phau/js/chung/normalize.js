// Chuẩn hóa chuỗi để tìm kiếm: bỏ dấu, đ→d, chữ thường, gộp khoảng trắng.
// "Động mạch  chủ" → "dong mach chu"
export function normalize(s) {
  return String(s == null ? "" : s)
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
