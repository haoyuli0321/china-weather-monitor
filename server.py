"""Standalone static server for the cloud big-screen page.

Serves this directory over HTTP and reproduces the security headers the page
received from the main platform (see yptKJ ``main.py``, ``/nlecloud`` branch),
so the stripped copy renders exactly as it does inside that project.

Usage:
    python server.py
    python server.py --host 0.0.0.0 --port 8020
"""

from __future__ import annotations

import argparse
import functools
import mimetypes
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# The page drives 10 ring/bar sizes through inline style attributes, so
# style-src-attr stays open. Everything else is locked to this origin.
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://unpkg.com; "
    "style-src 'self' https://fonts.googleapis.com; "
    "style-src-attr 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; "
    "object-src 'none'; base-uri 'none'; form-action 'none'; "
    "frame-ancestors 'none'"
)

STATIC_SUFFIXES = {".css", ".js", ".json", ".woff2", ".svg"}


class BigScreenHandler(SimpleHTTPRequestHandler):
    """Static handler with the same header set as the main platform."""

    server_version = "nlecloud-standalone"

    def end_headers(self) -> None:
        self.send_header("Content-Security-Policy", CONTENT_SECURITY_POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Permissions-Policy",
            "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
        )
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        suffix = Path(self.path.split("?", 1)[0]).suffix.lower()
        if suffix in STATIC_SUFFIXES:
            self.send_header("Cache-Control", "public, max-age=300")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, path):  # type: ignore[override]
        """Never expose a directory listing, matching the main platform."""
        self.send_error(404, "Not Found")
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description="云端数据大屏独立版静态服务器")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8020)
    args = parser.parse_args()

    mimetypes.add_type("font/woff2", ".woff2")
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("application/json", ".json")
    mimetypes.add_type("image/svg+xml", ".svg")

    handler = functools.partial(BigScreenHandler, directory=str(ROOT))
    with ThreadingHTTPServer((args.host, args.port), handler) as httpd:
        print(f"云端数据大屏已启动: http://{args.host}:{args.port}/")
        print("按 Ctrl+C 停止服务")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n服务已停止")


if __name__ == "__main__":
    main()
