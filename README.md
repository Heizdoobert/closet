# MyCloset

Quản lý tủ đồ cá nhân — web app tĩnh một file (`index.html`), đồng bộ hai chiều với một Google Sheet qua Google Apps Script Web App (`Code.gs`) dùng chung một secret token.

## 1. Tổng quan

- **Một file app duy nhất**: `index.html` (đổi tên từ `mycloset.html`). Không build step, không cài dependency — Tailwind CSS, Chart.js và icon tải từ CDN khi chạy.
- **Local-first**: dữ liệu app lưu trong localStorage của trình duyệt; mỗi lần lưu ghi local trước.
- **Google Sheet là nguồn sự thật (khi đã cấu hình sync)**: khởi động app sẽ fetch dữ liệu remote và render bằng dữ liệu đó; chưa cấu hình sync → app chạy thuần chế độ local.
- **Mỗi lần lưu = push toàn bộ trạng thái** (toàn bộ danh sách item + settings) lên Sheet — không ghi cục bộ từng phần.
- **Nhiều thiết bị**: last-write-wins; phía server có script lock chống ghi dở dang (torn write).
- **Bảo mật bằng token**: cả `doGet` và `doPost` đều fail-closed — token sai là từ chối.
- App chạy được cả từ `file://` trên trình duyệt hiện đại bất kỳ.

## 2. Cấu trúc repo

| File | Vai trò |
| --- | --- |
| `index.html` | Toàn bộ app; cấu hình sync (URL + token) **không nằm trong code** — nhập trong app, lưu localStorage theo thiết bị |
| `Code.gs` | Backend Apps Script (Web App `doGet`/`doPost`); chứa `SECRET_TOKEN` ở dạng **placeholder** — BẮT BUỘC đổi thành secret của bạn |
| `README.md` | Tài liệu này |

**Hai giá trị cần khớp (client không còn chứa hằng số token/URL nào):**

| Giá trị | Nằm ở | Vai trò |
| --- | --- | --- |
| `SECRET_TOKEN` | Apps Script của bạn (Code.gs sau khi đã đổi) | Token phía server (fail-closed ở `doGet`/`doPost`) |
| Cấu hình sync trong app | Tab Cài đặt → Đồng bộ Sheet (lưu localStorage) | `URL /exec` của deployment + `token` — phải khớp byte-cho-byte với `SECRET_TOKEN` |

## 3. Bảo mật (an toàn cho repo PUBLIC)

### 3.1 Vì sao repo public an toàn

- Code trong repo **KHÔNG chứa token thật, không chứa URL deployment**: `Code.gs` ship với placeholder `SECRET_TOKEN = 'CHANGE_ME_SET_YOUR_OWN_SECRET'`, còn client (`index.html`) chỉ đọc cấu hình sync từ localStorage của thiết bị đã nhập.
- Kết luận: **code không chứa secret, repo public an toàn; token thật chỉ tồn tại trong Apps Script + localStorage các thiết bị**.
- Không có cơ chế che token ở phía server — token đúng là đủ quyền: ai biết token của bạn đều **đọc/ghi toàn bộ Sheet** của bạn.
- Logic "chưa cấu hình = không bao giờ push dữ liệu mẫu" bảo vệ Sheet khỏi thiết bị chưa nhập cấu hình, nhưng vẫn phải coi token như mật khẩu và xoay ngay khi nghi lộ (mục 8).

### 3.2 Quy tắc token

- Token nhập trong app (Cài đặt → Đồng bộ Sheet) phải **khớp byte-cho-byte** với `SECRET_TOKEN` trong Apps Script của bạn — lệch một ký tự là lỗi `unauthorized`.
- **Xoay token** = đổi `SECRET_TOKEN` trong Apps Script + redeploy → cập nhật token trong app trên **mỗi thiết bị** (chi tiết mục 8).
- Khi nghi lộ token: xoay ngay theo quy tắc trên, coi token cũ như đã lộ.

## 4. Setup lần đầu (deploy Code.gs)

1. Tạo một **Google Sheet mới** (Sheet trống).
2. Trong Sheet: **Extensions → Apps Script** → xóa code mẫu → dán toàn bộ nội dung `Code.gs`.
3. Đổi `const SECRET_TOKEN = 'CHANGE_ME_SET_YOUR_OWN_SECRET'` thành secret **của BẠN** (tự chọn, giữ bí mật — càng dài, ngẫu nhiên, càng tốt).
4. **Deploy → New deployment → chọn type "Web app"**.
5. Thiết lập: **Execute as: Me**, **Who has access: Anyone** → **Deploy** (cho phép truy cập).
   - "Anyone" là **bắt buộc**: fetch của app là cross-origin, anonymous (không có phiên đăng nhập Google). Bảo mật do token đảm nhận (fail-closed 2 phía), không do quyền deployment.
6. Copy **URL `/exec`** của deployment vừa tạo.
7. **Dùng app**: mở `https://heizdoobert.github.io/closet/` (GitHub Pages) hoặc mở file `index.html` bằng trình duyệt → tab **Cài đặt → Đồng bộ Sheet** → dán URL `/exec` + token (trùng `SECRET_TOKEN` ở bước 3) → **Lưu cấu hình** → **F5** (reload).
8. **Mỗi thiết bị mới làm bước 7 một lần** — cấu hình lưu trong localStorage của chính thiết bị đó.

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

- Mở `https://heizdoobert.github.io/closet/` (GitHub Pages) hoặc mở file `index.html` bằng trình duyệt hiện đại bất kỳ — **chạy được từ `file://`**, không cần server, không build, không cài đặt (CDN load Tailwind/Chart.js/icons khi mở trang).
- **Chưa cấu hình sync**: app chạy **chế độ local** — dữ liệu chỉ nằm trong trình duyệt của thiết bị này, không có toast sync, không push.
- **Đã cấu hình sync**: dữ liệu **tự đồng bộ lên Sheet mỗi lần lưu**; mở app trên thiết bị khác (đã nhập cùng cấu hình) sẽ nhận dữ liệu mới nhất (fetch khi khởi động).
- Thêm / sửa / xóa món đồ, gắn ảnh (lưu dạng base64 lên Sheet), phân loại theo brand, màu, size, mùa, tình trạng, giá và ngày mua.
- Lỗi mạng không chặn thao tác: app vẫn lưu local và báo trạng thái chưa đồng bộ (xem mục 7).
- ⚠️ **Nút "Khôi phục dữ liệu mẫu"**: ghi đè **cả Sheet lẫn mọi thiết bị khác** — **không thể hoàn tác, không có backup**. Chỉ bấm khi thực sự muốn về trạng thái mẫu.

## 7. Troubleshooting

| Triệu chứng | Nguyên nhân | Cách xử lý |
| --- | --- | --- |
| Mở URL `/exec` (GET) trả về trang sign-in Google / HTML | Deployment không phải "Anyone", hoặc "Execute as" sai | Tạo lại deployment đúng mục 4, bước 4–5 |
| Toast "Đã lưu local, nhưng chưa sync..." | Token không khớp / URL sai / offline | Kiểm tra cấu hình (URL + token) trong tab **Cài đặt → Đồng bộ Sheet**, kiểm tra mạng |
| Toast "Lưu cục bộ — chưa đồng bộ" | Boot fetch thất bại — app chỉ chạy local cho tới khi reload | Kiểm tra tab **Cài đặt → Đồng bộ Sheet**, sửa URL/token/quyền deployment rồi F5 |
| Sync không hoạt động (app chạy local) | Chưa nhập cấu hình, URL sai, hoặc token lệch `SECRET_TOKEN` | Mở tab **Cài đặt → Đồng bộ Sheet** → kiểm tra/điền URL + token → Lưu cấu hình → F5 |

**Mã lỗi trả về từ server** (khi sync thất bại):

`unauthorized` · `bad json` · `items_must_be_array` · `invalid_price` · `cell_too_long` · `busy`

- `unauthorized` → token nhập trong app lệch với `SECRET_TOKEN` trong Apps Script (phải khớp byte-cho-byte) hoặc cấu hình chưa lưu.
- `busy` → server đang giữ script lock ghi → thử lại sau vài giây.
- `cell_too_long` → ảnh vượt 45000 ký tự base64 hoặc giá trị cột quá dài → thu nhỏ ảnh/giá trị.
- `invalid_price` / `items_must_be_array` / `bad json` → payload sai định dạng.

## 8. Thay đổi token / đổi URL

### 8.1 Xoay token (thay secret)

1. Trong Apps Script của bạn (file `Code.gs`): đổi `SECRET_TOKEN` thành giá trị mới.
2. Redeploy Web app (mục 4, bước 4–5) — deployment mới sẽ **cấp URL `/exec` mới**.
3. Trên **mỗi thiết bị**: app → tab **Cài đặt → Đồng bộ Sheet** → cập nhật token (và URL nếu đổi) → **Lưu cấu hình** → F5.

### 8.2 Đổi URL deployment

- **Mỗi lần New deployment là một URL `/exec` MỚI** — URL cũ có thể hết tác dụng.
- Nếu URL mới khác URL đang dùng → cập nhật trường URL trong tab **Cài đặt → Đồng bộ Sheet** của từng thiết bị.
- Sau khi đổi: F5; nếu vẫn thấy "chưa đồng bộ" → URL/token đang lệch nhau.

---

*Lưu ý cuối: code không chứa secret, repo public an toàn; token thật chỉ tồn tại trong Apps Script + localStorage các thiết bị. Token đúng = quyền đọc/ghi toàn bộ Sheet của bạn — coi token như mật khẩu.*
