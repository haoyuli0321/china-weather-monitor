"""Standalone static + GeoJSON proxy + AI weather assistant backend server.

Serves this directory over HTTP, blocks direct download of backend Python/env
files, proxies provincial GeoJSON boundaries via `/api/geo/<adcode>`, and handles
weather-only AI assistant queries via `POST /api/assistant` (using private
server-side config in `backend_llm.py`).

Usage:
    python server.py
    python server.py --host 0.0.0.0 --port 8020
"""

from __future__ import annotations

import argparse
import functools
import json
import mimetypes
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import backend_llm

def _get_bundle_dir() -> Path:
    """Return read-only static asset root (supports PyInstaller _MEIPASS)."""
    meipass = getattr(sys, "_MEIPASS", None)
    return Path(meipass) if meipass else Path(__file__).resolve().parent


def _get_app_dir() -> Path:
    """Return writable directory next to the .exe (or repo root in dev mode)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


ROOT = _get_bundle_dir()
APP_DIR = _get_app_dir()
PROV_CACHE_DIR = (APP_DIR / "cache" / "provinces") if getattr(sys, "frozen", False) else (ROOT / "vendor" / "provinces")
ADCODE_RE = re.compile(r"^/api/geo/([1-9]\d{5})(?:\?.*)?$")

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://unpkg.com; "
    "style-src 'self' https://fonts.googleapis.com; "
    "style-src-attr 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; "
    "connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com "
    "https://geo.datav.aliyun.com; "
    "object-src 'none'; base-uri 'none'; form-action 'none'; "
    "frame-ancestors 'none'"
)

STATIC_SUFFIXES = {".css", ".js", ".json", ".woff2", ".svg"}
BLOCKED_SUFFIXES = {".py", ".pyc", ".pyo", ".bat", ".cmd", ".env", ".ini", ".cfg", ".log"}
DATAV_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://datav.aliyun.com/portal/school/atlas/area_selector",
}

_LOCATE_CACHE: dict[str, object] = {"ts": 0.0, "data": None}
_LOCATE_TTL_SEC = 600.0
_VALID_ADCODE_RE = re.compile(r"^[1-8]\d{5}$")


def _parse_pconline_payload(raw: bytes) -> dict[str, object] | None:
    """Parse GBK/UTF-8 JSON from PConline IP geolocation service."""
    text = ""
    for enc in ("gb18030", "utf-8"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if not text:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    pro = str(data.get("pro") or "").strip()
    city = str(data.get("city") or "").strip()
    district = str(data.get("region") or "").strip()
    adcode = str(data.get("proCode") or "").strip()
    if adcode in ("999999", "000000") or not _VALID_ADCODE_RE.match(adcode):
        adcode = ""
    if not adcode and not pro:
        return None
    return {
        "ok": True,
        "adcode": adcode,
        "province": pro,
        "city": city,
        "district": district,
        "source": "ip",
    }


def locate_by_ip(force: bool = False) -> dict[str, object]:
    """Resolve approximate Chinese province/city via public IP (privacy-safe, no IP echoed)."""
    now = time.monotonic()
    cached = _LOCATE_CACHE.get("data")
    if not force and isinstance(cached, dict) and (now - float(_LOCATE_CACHE["ts"] or 0.0)) < _LOCATE_TTL_SEC:
        return cached

    headers = {"User-Agent": DATAV_HEADERS["User-Agent"]}

    # 1. 国内直连优先（支持省/市/区与 6 位省级 adcode，代理分流环境下依然准）
    for pc_url in (
        "https://whois.pconline.com.cn/ipJson.jsp?json=true",
        "http://whois.pconline.com.cn/ipJson.jsp?json=true",
    ):
        try:
            req = urllib.request.Request(pc_url, headers=headers)
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                parsed = _parse_pconline_payload(resp.read())
                if parsed:
                    _LOCATE_CACHE["ts"] = now
                    _LOCATE_CACHE["data"] = parsed
                    return parsed
        except (urllib.error.URLError, TimeoutError, OSError):
            continue

    # 2. 备用通道（返回经纬度与中文省市）
    fallback_urls = (
        "http://ip-api.com/json/?lang=zh-CN&fields=status,countryCode,regionName,city,lat,lon",
        "https://ipwho.is/?lang=zh-CN",
    )
    for url in fallback_urls:
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            if not isinstance(data, dict):
                continue
            cc = str(data.get("countryCode") or data.get("country_code") or "").upper()
            ok = data.get("status") == "success" or data.get("success") is True
            if not ok or cc not in ("CN", "HK", "MO", "TW"):
                continue
            pro = str(data.get("regionName") or data.get("region") or "").strip()
            city = str(data.get("city") or "").strip()
            lat = data.get("lat") if data.get("lat") is not None else data.get("latitude")
            lng = data.get("lon") if data.get("lon") is not None else data.get("longitude")
            result: dict[str, object] = {
                "ok": True,
                "adcode": "",
                "province": pro,
                "city": city,
                "district": "",
                "source": "ip",
            }
            if isinstance(lat, (int, float)) and isinstance(lng, (int, float)):
                result["lat"] = round(float(lat), 4)
                result["lng"] = round(float(lng), 4)
            _LOCATE_CACHE["ts"] = now
            _LOCATE_CACHE["data"] = result
            return result
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            continue

    return {"ok": False, "reason": "location_unavailable"}


def fetch_province_geojson(adcode: str) -> bytes | None:
    """Return provincial sub-region GeoJSON bytes, using local cache when present."""
    if adcode == "370000":
        local_sd = ROOT / "vendor" / "shandong.json"
        if local_sd.is_file():
            return local_sd.read_bytes()

    cached = PROV_CACHE_DIR / f"{adcode}.json"
    if cached.is_file() and cached.stat().st_size > 100:
        return cached.read_bytes()

    urls = [
        f"https://geo.datav.aliyun.com/areas_v3/bound/{adcode}_full.json",
        f"https://geo.datav.aliyun.com/areas_v3/bound/{adcode}.json",
    ]
    if adcode == "710000":
        urls.reverse()

    for url in urls:
        req = urllib.request.Request(url, headers=DATAV_HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = resp.read()
                if data and data.lstrip().startswith(b"{"):
                    try:
                        PROV_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                        cached.write_bytes(data)
                    except OSError:
                        pass
                    return data
        except (urllib.error.URLError, TimeoutError, OSError):
            continue
    return None


def _is_blocked_static_path(raw_path: str) -> bool:
    clean = urllib.parse.unquote(raw_path.split("?", 1)[0])
    parts = [p for p in clean.split("/") if p]
    for p in parts:
        if p.startswith(".") or p == "__pycache__":
            return True
    suffix = Path(clean).suffix.lower()
    return suffix in BLOCKED_SUFFIXES


class BigScreenHandler(SimpleHTTPRequestHandler):
    """Static handler + provincial GeoJSON proxy + private AI assistant API."""

    server_version = "weather-bigscreen"

    def _send_json(self, status: int, payload: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802
        clean = self.path.split("?", 1)[0]
        if clean == "/api/ping":
            self._send_json(200, b'{"ok":true}')
            return
        if clean == "/api/locate":
            force = "force=1" in self.path
            payload = json.dumps(locate_by_ip(force=force), ensure_ascii=False).encode("utf-8")
            self._send_json(200, payload)
            return

        m = ADCODE_RE.match(self.path)
        if m:
            payload = fetch_province_geojson(m.group(1))
            if payload is None:
                self._send_json(502, b'{"error":"province_geojson_unavailable"}')
                return
            self._send_json(200, payload)
            return

        if _is_blocked_static_path(self.path):
            self.send_error(404, "Not Found")
            return

        super().do_GET()

    def do_HEAD(self) -> None:  # noqa: N802
        if _is_blocked_static_path(self.path):
            self.send_error(404, "Not Found")
            return
        super().do_HEAD()

    def do_POST(self) -> None:  # noqa: N802
        clean = self.path.split("?", 1)[0]
        if clean != "/api/assistant":
            self._send_json(404, b'{"ok":false,"reply":"Not Found"}')
            return

        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > 32768:
            self._send_json(400, b'{"ok":false,"reply":"\xe8\xaf\xb7\xe6\xb1\x82\xe5\x86\x85\xe5\xae\xb9\xe6\x97\xa0\xe6\x95\x88"}')
            return

        try:
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))
            if not isinstance(body, dict):
                raise ValueError("json body must be an object")
        except (OSError, ValueError):
            self._send_json(400, b'{"ok":false,"reply":"JSON \xe6\xa0\xbc\xe5\xbc\x8f\xe9\x94\x99\xe8\xaf\xaf"}')
            return

        result = backend_llm.handle_assistant_request(body)
        data = json.dumps(result, ensure_ascii=False).encode("utf-8")
        self._send_json(200, data)

    def end_headers(self) -> None:
        self.send_header("Content-Security-Policy", CONTENT_SECURITY_POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Permissions-Policy",
            "camera=(), geolocation=(self), microphone=(self), payment=(), usb=()",
        )
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        clean = self.path.split("?", 1)[0]
        if clean == "/api/ping":
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        else:
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        suffix = Path(clean).suffix.lower()
        if clean.startswith("/api/geo/") or suffix in STATIC_SUFFIXES:
            self.send_header("Cache-Control", "public, max-age=300")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, path):  # type: ignore[override]
        """Never expose a directory listing."""
        self.send_error(404, "Not Found")
        return None

    def log_message(self, format: str, *args: object) -> None:
        """Avoid AttributeError when running inside a PyInstaller --windowed exe."""
        if sys.stderr is None:
            return
        super().log_message(format, *args)


def register_mimetypes() -> None:
    mimetypes.add_type("font/woff2", ".woff2")
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("application/json", ".json")
    mimetypes.add_type("image/svg+xml", ".svg")


def start_background_server(
    host: str = "127.0.0.1", preferred_port: int = 8020
) -> tuple[ThreadingHTTPServer, int]:
    """Start the local HTTP server in a daemon thread, auto-falling back to a free port."""
    register_mimetypes()
    handler = functools.partial(BigScreenHandler, directory=str(ROOT))
    try:
        httpd = ThreadingHTTPServer((host, preferred_port), handler)
    except OSError:
        httpd = ThreadingHTTPServer((host, 0), handler)
    port = int(httpd.server_address[1])
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def main() -> None:
    parser = argparse.ArgumentParser(description="中国实时气象与空气质量监测大屏服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8020)
    args = parser.parse_args()

    register_mimetypes()
    handler = functools.partial(BigScreenHandler, directory=str(ROOT))
    with ThreadingHTTPServer((args.host, args.port), handler) as httpd:
        print(f"中国实时气象与空气质量监测大屏已启动: http://{args.host}:{args.port}/")
        print("支持全国 34 省动态下钻 + 后端私有 AI 气象语言助手（/api/assistant）")
        print("按 Ctrl+C 停止服务")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n服务已停止")


if __name__ == "__main__":
    main()
