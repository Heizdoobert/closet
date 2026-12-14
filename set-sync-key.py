#!/usr/bin/env python3
"""One-shot: ghi Web App URL + SECRET_TOKEN làm default trong index.html.

Chạy MỘT lần mỗi khi đổi key:  python set-sync-key.py
- Token nhập vào prompt ẩn (getpass): không in ra, không log, không vào chat.
- Idempotent: chạy lại khi xoay key sẽ thay đè 2 dòng default cũ.
- Sau khi chạy: git add index.html && git commit && git push
  → GitHub Pages rebuild → mọi thiết bị mở app là sync, không cần nhập gì.

LƯU Ý AN TOÀN (quyết định của chủ repo): key nằm trong repo PUBLIC =
ai cũng đọc/ghi được Sheet. Đổi key định kỳ + xoá deployment cũ mỗi lần xoay.
"""
import getpass
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "index.html"
DEFAULT_URL = "https://script.google.com/macros/s/AKfycbyuVUFeY3hvsWYz9HUcByLRWDRpLTzXG7BYDWWiWUk836Wzpg7TAqr1Xl-PBLFoXxop/exec"


def js_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("'", "\\'")


def main() -> None:
    url = input(f"Web App URL (/exec) [Enter = default]: ").strip() or DEFAULT_URL
    if not url.startswith("https://script.google.com/"):
        sys.exit("URL không hợp lệ — phải là https://script.google.com/macros/s/…/exec "
                 "(lấy ở phone: Cài đặt → Đồng bộ Sheet; hoặc Apps Script → Manage deployments). "
                 "KHÔNG phải URL trang app (github.io).")
    if sys.stdin.isatty():
        token = getpass.getpass("SECRET_TOKEN (nhập ẩn, không hiện): ").strip()
    else:  # pipe/CI: đọc từ stdin (test tự động)
        token = sys.stdin.readline().strip()
    if not url.startswith("https://script.google.com/"):
        sys.exit("URL không hợp lệ — phải bắt đầu bằng https://script.google.com/")
    if not token:
        sys.exit("Token rỗng — không ghi gì.")
    src = TARGET.read_text(encoding="utf-8")
    out = re.sub(r"let MYCLOSET_SYNC_URL = '.*?';",
                 "let MYCLOSET_SYNC_URL = '" + js_escape(url) + "';", src, count=1)
    out = re.sub(r"let MYCLOSET_SYNC_TOKEN = '.*?';",
                 "let MYCLOSET_SYNC_TOKEN = '" + js_escape(token) + "';", out, count=1)
    if out == src:
        sys.exit("Không tìm thấy 2 dòng default trong index.html — file đã đổi format?")
    TARGET.write_text(out, encoding="utf-8")
    print("Đã ghi default sync vào index.html (token không in ra, không lưu chỗ khác).")
    print("Bước còn lại: git add index.html && git commit -m \"...\" && git push")


if __name__ == "__main__":
    main()