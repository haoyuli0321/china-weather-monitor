"""Desktop application launcher for China Weather & Air Quality Monitor.

Starts the embedded Python HTTP backend (static assets + /api/geo + /api/locate +
/api/assistant) on localhost and opens a native desktop window via pywebview
(Windows Edge WebView2). Falls back to Edge/Chrome standalone --app window if
pywebview is unavailable.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

import server

APP_TITLE = "中国实时气象与空气质量监测平台"


def _find_chromium_binary() -> str | None:
    candidates = [
        Path(os.environ.get("ProgramFiles(x86)", "")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", "")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", "")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("ProgramFiles(x86)", "")) / "Google/Chrome/Application/chrome.exe",
    ]
    for path in candidates:
        if path.is_file():
            return str(path)
    for name in ("msedge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    return None


def _launch_browser_app_fallback(url: str) -> None:
    """Open standalone Edge/Chrome --app window and block until it closes."""
    exe = _find_chromium_binary()
    if exe:
        profile_dir = server.APP_DIR / "cache" / "browser-profile"
        try:
            profile_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        cmd = [
            exe,
            f"--app={url}",
            "--start-maximized",
            f"--user-data-dir={profile_dir}",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        try:
            proc = subprocess.Popen(cmd)
            proc.wait()
            return
        except OSError:
            pass
    webbrowser.open(url)


def main() -> None:
    httpd, port = server.start_background_server(host="127.0.0.1", preferred_port=8020)
    url = f"http://127.0.0.1:{port}/"
    try:
        try:
            import webview  # type: ignore[import-not-found]
        except ImportError:
            webview = None

        if webview is not None:
            try:
                webview.create_window(
                    APP_TITLE,
                    url=url,
                    width=1440,
                    height=840,
                    min_size=(960, 560),
                    background_color="#07111f",
                    maximized=True,
                )
                gui = "edgechromium" if sys.platform == "win32" else None
                webview.start(gui=gui)
                return
            except Exception:
                pass
        _launch_browser_app_fallback(url)
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
