# MyCloset

Quản lý tủ đồ cá nhân — web app tĩnh một file (`index.html`), đồng bộ hai chiều với một Google Sheet qua Google Apps Script Web App (`Code.gs`) dùng chung một secret token.

## 1. Tổng quan

- **Một file app duy nhất**: `index.html` (đổi tên từ `mycloset.html`). Không build step, không cài dependency — Tailwind CSS, Chart.js và icon tải từ CDN khi chạy.
- **Google Sheet là nguồn sự thật**: mỗi lần khởi động, app fetch dữ liệu remote **trước** khi render lần đầu.
- **Mỗi lần lưu = push toàn bộ trạng thái** (toàn bộ danh sách item + settings) lên Sheet — không ghi cục bộ từng phần.
- **Nhiều thiết bị**: last-write-wins; phía server có script lock chống ghi dở dang (torn write).
- **Bảo mật bằng token**: cả `doGet` và `doPost` đều fail-closed — token sai là từ chối.
- App chạy được cả từ `file://` trên trình duyệt hiện đại bất kỳ.

## 2. Cấu trúc repo

| File | Vai trò |
| --- | --- |
| `index.html` | Toàn bộ app; chứa `MYCLOSET_SYNC_TOKEN`, `MYCLOSET_SYNC_URL` |
| `Code.gs` | Backend Apps Script (Web App `doGet`/`doPost`); chứa `SECRET_TOKEN` |
| `README.md` | Tài liệu này |

**Ba hằng số cần khớp nhau:**

| Hằng số | Nằm ở | Vai trò |
| --- | --- | --- |
| `SECRET_TOKEN` | `Code.gs` | Token phía server (fail-closed ở `doGet`/`doPost`) |
| `MYCLOSET_SYNC_TOKEN` | `index.html` | Token phía client — phải khớp byte-cho-byte với `SECRET_TOKEN` |
| `MYCLOSET_SYNC_URL` | `index.html` | URL `/exec` của deployment Web app |

## 3. Bảo mật

### 3.1 Repo PHẢI ở chế độ PRIVATE

- Token đồng bộ nằm **ngay trong source client** (`index.html`). Nếu repo public, bất kỳ ai cũng đọc được token và dùng nó để **đọc/ghi toàn bộ Sheet** của bạn.
- Không có cơ chế che token ở phía server — token đúng là đủ quyền.
- Kết luận: **không bao giờ đẩy repo này lên repo public**, kể cả khi đã đổi token (commit cũ vẫn còn lộ).

### 3.2 Quy tắc token

- `SECRET_TOKEN` (Code.gs) và `MYCLOSET_SYNC_TOKEN` (index.html) phải **khớp byte-cho-byte** — lệch một ký tự là lỗi `unauthorized`.
- **Xoay token** = đổi **cả hai** hằng số → redeploy Web app → mở lại app (URL deployment mới có thể đổi, xem mục 8).
- Khi nghi lộ token: xoay ngay theo quy tắc trên, coi token cũ như đã lộ.

## 4. Setup lần đầu (deploy Code.gs)

1. Tạo một **Google Sheet mới** (Sheet trống).
2. Trong Sheet: **Extensions → Apps Script** → xóa code mẫu → dán toàn bộ nội dung `Code.gs`.
3. Gán `const SECRET_TOKEN = "THE_TOKEN"` (giá trị bạn tự chọn, giữ bí mật).
4. **Deploy → New deployment → chọn type "Web app"**.
5. Thiết lập: **Execute as: Me**, **Who has access: Anyone** → **Deploy** (cho phép truy cập).
   - "Anyone" là **bắt buộc**: fetch của app là cross-origin, anonymous (không có phiên đăng nhập Google). Bảo mật do token đảm nhận (fail-closed 2 phía), không do quyền deployment.
6. Copy **URL `/exec`** của deployment vừa tạo → gán vào `MYCLOSET_SYNC_URL` trong `index.html`.
7. Gán `MYCLOSET_SYNC_TOKEN` trong `index.html` **trùng khớp** với `SECRET_TOKEN`.
8. Mở `index.html` bằng trình duyệt → app fetch Sheet → hoạt động.

**Kiểm tra nhanh:** nếu mở URL `/exec` bằng trình duyệt mà thấy trang đăng nhập Google / HTML thì quyền deployment chưa đúng (phải là "Anyone").

## 5. Định dạng dữ liệu trên Sheet

### 5.1 Sheet `items`

- **Hàng 1** = 13 tiêu đề theo đúng thứ tự:
  `id, name, image, brand, category, color, size, status, statusDate, season, tags, price, purchaseDate`
- **Một item = một hàng** ngay dưới hàng tiêu đề.
- Cột `tags`: các tag nối với nhau bằng ký tự **U+001F** (unit separator).
- Cột `image`: lưu **data-URL base64**, giới hạn **≤ 45000 ký tự**.
- Chống công thức: giá trị bắt đầu bằng `=`, `+` hoặc `@` được thêm dấu `'` ở đầu để Sheet lưu dạng text.

### 5.2 Sheet `settings`

- `A1`: nhãn (label).
- `A2`: `updatedAt` — dạng text (không phải cell ngày giờ).
- `A3`: JSON toàn bộ settings.

### 5.3 Nguyên tắc ghi

- Ghi là **push toàn bộ trạng thái** mỗi lần lưu — Sheet luôn phản ánh đúng trạng thái cuối.
- Server giữ **script lock** trong thời gian ghi → tránh torn write khi 2 thiết bị lưu gần cùng lúc.
- Xung đột giữa thiết bị: **last-write-wins** (không có merge).

## 6. Cách dùng

- Mở `index.html` bằng trình duyệt hiện đại bất kỳ — **chạy được từ `file://`**, không cần server, không build, không cài đặt (CDN load Tailwind/Chart.js/icons khi mở trang).
- Thêm / sửa / xóa món đồ, gắn ảnh (lưu dạng base64 lên Sheet), phân loại theo brand, màu, size, mùa, tình trạng, giá và ngày mua.
- Dữ liệu **tự đồng bộ lên Sheet mỗi lần lưu**; mở app trên thiết bị khác sẽ nhận dữ liệu mới nhất (fetch trước khi render).
- Lỗi mạng không chặn thao tác: app vẫn lưu local và báo trạng thái chưa đồng bộ (xem mục 7).
- ⚠️ **Nút "Khôi phục dữ liệu mẫu"**: ghi đè **cả Sheet lẫn mọi thiết bị khác** — **không thể hoàn tác, không có backup**. Chỉ bấm khi thực sự muốn về trạng thái mẫu.

## 7. Troubleshooting

| Triệu chứng | Nguyên nhân | Cách xử lý |
| --- | --- | --- |
| Mở URL `/exec` (GET) trả về trang sign-in Google / HTML | Deployment không phải "Anyone", hoặc "Execute as" sai | Tạo lại deployment đúng mục 4, bước 4–5 |
| Toast "Đã lưu local, nhưng chưa sync..." | Token không khớp / URL sai / offline | Kiểm tra `MYCLOSET_SYNC_TOKEN`, `MYCLOSET_SYNC_URL`, mạng |
| "Lưu cục bộ — chưa đồng bộ" | Boot fetch thất bại — app chỉ chạy local cho tới khi reload | Sửa URL/token/quyền deployment rồi reload |

**Mã lỗi trả về từ server** (khi sync thất bại):

`unauthorized` · `bad json` · `items_must_be_array` · `invalid_price` · `cell_too_long` · `busy`

- `unauthorized` → token lệch giữa 2 file (phải khớp byte-cho-byte).
- `busy` → server đang giữ script lock ghi → thử lại sau vài giây.
- `cell_too_long` → ảnh vượt 45000 ký tự base64 hoặc giá trị cột quá dài → thu nhỏ ảnh/giá trị.
- `invalid_price` / `items_must_be_array` / `bad json` → payload sai định dạng.

## 8. Thay đổi token / đổi URL

### 8.1 Xoay token (thay secret)

1. Trong `Code.gs`: đổi `SECRET_TOKEN` thành giá trị mới.
2. Trong `index.html`: đổi `MYCLOSET_SYNC_TOKEN` thành **cùng giá trị** đó.
3. Redeploy Web app (mục 4, bước 4–5) — deployment mới sẽ **cấp URL `/exec` mới**.
4. Kiểm tra URL (mục 8.2) → mở lại app.

### 8.2 Đổi URL deployment

- **Mỗi lần New deployment là một URL `/exec` MỚI** — URL cũ có thể hết tác dụng.
- Nếu URL mới **khác** `MYCLOSET_SYNC_URL` trong `index.html` → cập nhật hằng số đó.
- Sau khi đổi: reload app; nếu thấy "chưa đồng bộ" → token/URL đang lệch nhau.

---

*Lưu ý cuối: repo PRIVATE + token giữ bí mật là 2 điều kiện sống còn của MyCloset. Vi phạm một trong hai = dữ liệu tủ đồ của bạn bị lộ.*
