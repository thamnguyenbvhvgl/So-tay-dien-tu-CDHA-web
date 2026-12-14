// Cấu hình phân hệ Giải phẫu hình ảnh.
// DATA_BASE: nơi đặt dữ liệu nặng (mô hình .glb, ảnh lát cắt) — repo GitHub riêng "giai-phau-data".
// Khi chạy thử trên máy (localhost), dữ liệu lấy từ Giai_phau/build/data (máy chủ cục bộ chạy ở thư mục Web_So_tay_CDHA).
export const VERSION = "20261214b";

const LOCAL = ["localhost", "127.0.0.1", ""].includes(location.hostname);
export const DATA_BASE = LOCAL
  ? "/Giai_phau/build/data/v1/"
  : "https://thamnguyenbvhvgl.github.io/giai-phau-data/v1/";
