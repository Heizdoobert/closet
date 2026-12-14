/**
 * MyCloset — Google Apps Script Web App (đồng bộ tủ đồ với Google Sheet)
 *
 * CÁCH DÙNG:
 * 1. Mở Google Sheet của bạn → Extensions → Apps Script
 * 2. Dán toàn bộ code này vào editor (thay file Code.gs mặc định)
 * 3. BẮT BUỘC đổi SECRET_TOKEN bên dưới thành secret RIÊNG CỦA BẠN (tự chọn, giữ bí mật)
 *    — repo có thể là PUBLIC → KHÔNG commit token thật lên repo; token thật chỉ tồn tại
 *      (a) trong Apps Script của bạn, (b) trong localStorage của từng thiết bị đã nhập cấu hình
 *      qua tab Cài đặt → Đồng bộ Sheet trong app (mỗi thiết bị nhập 1 lần)
 * 4. Deploy → New deployment → type: Web app
 *    - Description: mycloset-sync
 *    - Execute as: Me
 *    - Who has access: Anyone
 *      (chọn "Anyone" để fetch cross-origin từ browser được — AN TOÀN vì mọi request
 *       không kèm đúng SECRET_TOKEN bên dưới sẽ bị từ chối)
 * 5. Copy URL /exec → nhập cùng token vào app (tab Cài đặt → Đồng bộ Sheet)
 *
 * CẤU TRÚC SHEET (tự tạo, không cần setup tay):
 * - Sheet "items":    hàng 1 là header (ITEMS_HEADERS — thứ tự KHÔNG được đổi), mỗi món đồ 1 hàng
 *                    (ảnh lưu base64, mọi cell được ép ≤ 45000 ký tự)
 * - Sheet "settings": A1 = 'settings_json', A2 = updatedAt (chuỗi ISO), A3 = JSON toàn bộ settings
 *
 * NGỮ NGHĨA ĐỒNG BỘ:
 * - Sheet là SOURCE OF TRUTH; last-write-wins giữa các thiết bị (không so timestamp client)
 * - Mọi lần ghi giữ LockService.getScriptLock() → các viết đồng thời được xếp hàng,
 *   không bao giờ có hàng "méo" do ghi xen kẽ
 * - Ghi ATOMIC: validate TẤT CẢ trước khi ghi (validation fail → sheet nguyên vẹn),
 *   rồi setValues MỘT LẦN cho cả khối dữ liệu (hàng 2..n); KHÔNG clearContent trước
 *   setValues → sheet không bao giờ bị để trống
 * - An toàn dữ liệu: cell văn bản bắt đầu bằng = + @ hoặc tab được tiền tố ' để Sheets
 *   không biến thành công thức sống (gỡ khi đọc lại); tags nối bằng ký tự tách \u001F nên
 *   tag chứa '|' vẫn là MỘT tag; ngày tháng lưu là chuỗi ISO thuần (number format @) để
 *   Sheets không tự chuyển thành Date
 *
 * MÃ LỖI (HTTP 200, { ok:false, error }):
 * - unauthorized         thiếu token / token sai
 * - bad json             body POST không phải JSON hợp lệ
 * - items_must_be_array  items có mặt nhưng không phải mảng
 * - invalid_price        giá một item không phải số hữu hạn
 * - cell_too_long        một cell dài hơn 45000 ký tự (hạn cứng của Sheets là 50k)
 * - busy: lock timeout   một viết khác đang giữ script lock quá 10 giây
 */

const SECRET_TOKEN = 'CHANGE_ME_SET_YOUR_OWN_SECRET'; // BẮT BUỘC đổi thành secret riêng của BẠN trước khi deploy — KHÔNG commit token thật vào repo

const ITEMS_SHEET = 'items';
const SETTINGS_SHEET = 'settings';
const ITEMS_HEADERS = ['id', 'name', 'image', 'brand', 'category', 'color', 'size', 'status', 'statusDate', 'season', 'tags', 'price', 'purchaseDate'];

// Hạn mềm cho chiều dài cell — dư địa an toàn dưới hạn cứng 50k ký tự của Sheets
const CELL_MAX = 45000;

// Tiền tố ' để Sheets coi cell là văn bản thuần (tránh biến = + @ tab thành công thức sống)
function forceText(v) {
  v = String(v == null ? '' : v);
  if (/^[=+@\t]/.test(v)) return "'" + v;
  return v;
}

// Gỡ tiền tố ' mà forceText đã thêm (chỉ gỡ khi đúng mẫu — không phá tên thật bắt đầu bằng ')
function unescapeText(v) {
  v = String(v == null ? '' : v);
  if (/^'(?==|\+|@|\t)/.test(v)) return v.slice(1);
  return v;
}

// Chuẩn hóa cell ngày: Date → 'YYYY-MM-DD', còn lại → chuỗi (rỗng nếu null/undefined)
function cellDate(v) {
  if (v instanceof Date) return v.toISOString().split('T')[0];
  return String(v == null ? '' : v);
}

// Nhận diện lỗi giữ lock (waitLock ném Error khi timeout)
function isLockTimeout(err) {
  return !!(err && (
    err.name === 'LockAcquisitionError' ||
    /lock service management error/i.test(String((err && err.message) || err))
  ));
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// GET ?token=*** → { ok: true, data: { items, settings, updatedAt } }
function doGet(e) {
  const token = (e && e.parameter && e.parameter.token) || '';
  if (token !== SECRET_TOKEN) {
    return jsonOut({ ok: false, error: 'unauthorized' });
  }
  try {
    return jsonOut({ ok: true, data: readAll() });
  } catch (err) {
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}

// POST body: { token, items, settings, updatedAt } → { ok: true }
// Lỗi: unauthorized, bad json, items_must_be_array, invalid_price, cell_too_long, busy: lock timeout
function doPost(e) {
  let payload = {};
  try {
    payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut({ ok: false, error: 'bad json' });
  }
  if (!payload || payload.token !== SECRET_TOKEN) {
    return jsonOut({ ok: false, error: 'unauthorized' });
  }
  try {
    const result = writeAll(payload);
    if (result && result.ok === false) {
      return jsonOut(result);
    }
    return jsonOut({ ok: true, updatedAt: payload.updatedAt });
  } catch (err) {
    if (isLockTimeout(err)) {
      return jsonOut({ ok: false, error: 'busy: lock timeout' });
    }
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}

function readAll() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const items = [];
  const itemsSheet = ss.getSheetByName(ITEMS_SHEET);
  if (itemsSheet && itemsSheet.getLastRow() > 1) {
    const n = itemsSheet.getLastRow() - 1;
    const values = itemsSheet.getRange(2, 1, n, ITEMS_HEADERS.length).getValues();
    values.forEach(function (row) {
      items.push({
        id: unescapeText(row[0]),
        name: unescapeText(row[1]),
        image: unescapeText(row[2]),
        brand: unescapeText(row[3]),
        category: unescapeText(row[4]),
        color: unescapeText(row[5]),
        size: unescapeText(row[6]),
        status: unescapeText(row[7]),
        statusDate: cellDate(row[8]),
        season: unescapeText(row[9]),
        tags: String(row[10] || '').split('\u001F').filter(Boolean),
        price: Number(row[11]) || 0,
        purchaseDate: cellDate(row[12])
      });
    });
  }
  let settings = null;
  let updatedAt = null;
  const settingsSheet = ss.getSheetByName(SETTINGS_SHEET);
  if (settingsSheet) {
    const rawTs = settingsSheet.getRange('A2').getValue();
    updatedAt = (rawTs instanceof Date) ? rawTs.toISOString() : (String(rawTs) || null);
    const raw = settingsSheet.getRange('A3').getValue();
    if (raw) {
      try { settings = JSON.parse(raw); } catch (err) { settings = null; }
    }
  }
  return { items: items, settings: settings, updatedAt: updatedAt };
}

// Ghi atomic + validate trước khi ghi:
//  1. Giữ script lock (release ở finally) — write đồng thời không xen kẽ
//  2. Validate TOÀN BỘ (items là mảng, price hợp lệ, mọi cell ≤ CELL_MAX, settings JSON ≤ CELL_MAX)
//     — fail ở đây thì sheet NGUYÊN VẸN (chưa setValues gì cả)
//  3. Ghi: items = setValues MỘT LẶN cho n = max(hàng cũ, hàng mới) hàng, hàng thừa pad rỗng
//     (không clearContent → không bao giờ có khoảng thời gian sheet trống)
//  4. settings chỉ ghi khi payload.settings !== undefined (undefined → giữ nguyên sheet cũ)
// items: undefined/null → bỏ qua khối items (giữ nguyên hàng hiện có); [] → xóa hết hàng
function writeAll(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000); // Apps Script Lock class KHÔNG có acquireLock — đúng là waitLock(ms)/tryLock(ms); timeout → ném Error → doPost trả 'busy: lock timeout'
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const itemsSheet = ss.getSheetByName(ITEMS_SHEET) || ss.insertSheet(ITEMS_SHEET);
    if (itemsSheet.getRange(1, 1).getValue() !== ITEMS_HEADERS[0]) {
      itemsSheet.getRange(1, 1, 1, ITEMS_HEADERS.length).setValues([ITEMS_HEADERS]);
    }

    // --- Validate + map rows TRƯỚC KHI ghi bất cứ gì vào sheet ---
    const items = payload.items;
    let mappedRows = null; // null = payload không có khối items → giữ nguyên hàng hiện có
    if (items !== undefined && items !== null) {
      if (!Array.isArray(items)) {
        return { ok: false, error: 'items_must_be_array' };
      }
      mappedRows = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i] || {};
        if (it.price !== undefined && it.price !== null && it.price !== '' && !Number.isFinite(Number(it.price))) {
          return { ok: false, error: 'invalid_price' };
        }
        const tags = Array.isArray(it.tags) ? it.tags : [];
        mappedRows.push([
          forceText(it.id),
          forceText(it.name),
          forceText(it.image),
          forceText(it.brand),
          forceText(it.category),
          forceText(it.color),
          forceText(it.size),
          forceText(it.status),
          forceText(it.statusDate),
          forceText(it.season),
          forceText(tags.join('\u001F')),
          Number(it.price) || 0,
          forceText(it.purchaseDate)
        ]);
      }
      for (let r = 0; r < mappedRows.length; r++) {
        for (let c = 0; c < mappedRows[r].length; c++) {
          if (String(mappedRows[r][c]).length > CELL_MAX) {
            return { ok: false, error: 'cell_too_long' };
          }
        }
      }
    }
    const settingsJson = (payload.settings !== undefined) ? JSON.stringify(payload.settings) : null;
    if (settingsJson !== null && settingsJson.length > CELL_MAX) {
      return { ok: false, error: 'cell_too_long' };
    }

    // --- Ghi items: atomic, không clearContent, ghi đè toàn khối ---
    const existingItemCount = Math.max(0, itemsSheet.getLastRow() - 1);
    const n = Math.max(existingItemCount, mappedRows ? mappedRows.length : 0);
    if (mappedRows !== null && n > 0) {
      const rows = mappedRows.slice();
      while (rows.length < n) {
        rows.push(['', '', '', '', '', '', '', '', '', '', '', '', '']);
      }
      const dataRange = itemsSheet.getRange(2, 1, n, ITEMS_HEADERS.length);
      dataRange.setNumberFormat('@'); // cell văn bản thuần — Sheets không tự chuyển ngày/số
      dataRange.setValues(rows);
    }

    // --- settings: chỉ ghi khi payload có khối settings ---
    if (payload.settings !== undefined) {
      const settingsSheet = ss.getSheetByName(SETTINGS_SHEET) || ss.insertSheet(SETTINGS_SHEET);
      settingsSheet.clearContents();
      settingsSheet.getRange('A1').setValue('settings_json');
      settingsSheet.getRange('A2').setNumberFormat('@').setValue(String(payload.updatedAt || new Date().toISOString()));
      settingsSheet.getRange('A3').setNumberFormat('@').setValue(settingsJson);
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}
