"""Build standalone Windows desktop .exe via PyInstaller.

- Generates a crisp 64x64 weather-themed .ico icon using only Python stdlib.
- Bundles only static frontend assets + offline maps; NEVER bundles `.env` so
  API keys are never baked into distributable executables.
"""

from __future__ import annotations

import importlib.util
import math
import shutil
import struct
import subprocess
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUILD_DIR = ROOT / "build"
DIST_DIR = ROOT / "dist"
EXE_NAME = "中国气象监测平台"


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def _blend(dst: list[int], src: tuple[int, int, int, float]) -> None:
    sr, sg, sb, sa = src
    if sa <= 0.0:
        return
    if sa >= 1.0:
        dst[0], dst[1], dst[2], dst[3] = sr, sg, sb, 255
        return
    da = dst[3] / 255.0
    out_a = sa + da * (1.0 - sa)
    if out_a <= 0.0:
        return
    dst[0] = int(round((sr * sa + dst[0] * da * (1.0 - sa)) / out_a))
    dst[1] = int(round((sg * sa + dst[1] * da * (1.0 - sa)) / out_a))
    dst[2] = int(round((sb * sa + dst[2] * da * (1.0 - sa)) / out_a))
    dst[3] = int(round(out_a * 255))


def generate_app_icon(out_path: Path) -> Path:
    """Create a 64x64 RGBA PNG-encoded Windows .ico icon using stdlib only."""
    size = 64
    rows = bytearray()
    for y in range(size):
        rows.append(0)  # PNG filter type 0
        for x in range(size):
            px = [0, 0, 0, 0]
            # Rounded dark slate-navy badge
            cx, cy = x - 31.5, y - 31.5
            rx = max(abs(cx) - 21.0, 0.0)
            ry = max(abs(cy) - 21.0, 0.0)
            sd_box = math.hypot(rx, ry) - 9.0
            if sd_box <= 1.0:
                cov = max(0.0, min(1.0, 0.8 - sd_box))
                t = y / (size - 1)
                bg = (int(9 + 6 * (1 - t)), int(22 + 12 * (1 - t)), int(42 + 18 * (1 - t)), cov)
                _blend(px, bg)
                if -1.6 <= sd_box <= 0.6:
                    _blend(px, (56, 189, 248, 0.55 * cov))

            # Golden sun (upper-right)
            d_sun = math.hypot(x - 40.5, y - 22.5)
            if d_sun <= 12.5:
                sun_cov = max(0.0, min(1.0, 10.5 - d_sun))
                glow = max(0.0, 1.0 - d_sun / 12.5) * 0.35
                _blend(px, (251, 191, 36, min(1.0, sun_cov + glow)))

            # Crisp sky-white weather cloud (lower-left / center)
            in_cloud = (
                math.hypot(x - 24.5, y - 34.0) <= 9.5
                or math.hypot(x - 34.5, y - 31.5) <= 10.5
                or math.hypot(x - 43.0, y - 36.5) <= 7.8
                or (22.0 <= x <= 44.0 and 35.0 <= y <= 44.3)
            )
            if in_cloud:
                _blend(px, (224, 242, 254, 0.96))

            # Cyan temperature accent bar at bottom
            if 18 <= x <= 46 and 49 <= y <= 52:
                _blend(px, (56, 189, 248, 0.95))

            rows.extend(px)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(rows), level=9)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )
    ico_header = struct.pack("<HHH", 0, 1, 1)
    ico_entry = struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(png), 22)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(ico_header + ico_entry + png)
    return out_path


def build() -> None:
    icon_path = generate_app_icon(BUILD_DIR / "app.ico")
    sep = ";" if sys.platform == "win32" else ":"

    datas = [
        (ROOT / "index.html", "."),
        (ROOT / "css", "css"),
        (ROOT / "js" / "weather-api.js", "js"),
        (ROOT / "js" / "dashboard.js", "js"),
        (ROOT / "vendor" / "echarts.min.js", "vendor"),
        (ROOT / "vendor" / "china.js", "vendor"),
        (ROOT / "vendor" / "shandong.js", "vendor"),
        (ROOT / "vendor" / "shandong.json", "vendor"),
    ]
    for src, _ in datas:
        if not src.exists():
            raise FileNotFoundError(f"Missing required build asset: {src}")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        EXE_NAME,
        "--icon",
        str(icon_path),
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR / "pyinstaller"),
        "--specpath",
        str(BUILD_DIR),
    ]
    if importlib.util.find_spec("webview") is not None:
        cmd.extend(["--collect-all", "webview"])
    if sys.platform == "win32":
        for pkg in ("pythonnet", "clr_loader"):
            if importlib.util.find_spec(pkg) is not None:
                cmd.extend(["--collect-all", pkg])
        if importlib.util.find_spec("clr") is not None:
            cmd.extend(["--hidden-import", "clr"])
        if importlib.util.find_spec("clr_loader") is not None:
            cmd.extend(["--hidden-import", "clr_loader"])
    for src, dst in datas:
        cmd.extend(["--add-data", f"{src}{sep}{dst}"])
    cmd.append(str(ROOT / "desktop_app.py"))

    print("Building desktop executable:", " ".join(cmd))
    subprocess.run(cmd, check=True, cwd=str(ROOT))

    # Provide .env.example next to dist exe (never copy private .env into dist)
    env_example = ROOT / ".env.example"
    if env_example.is_file():
        shutil.copy2(env_example, DIST_DIR / ".env.example")

    exe_suffix = ".exe" if sys.platform == "win32" else ""
    out_exe = DIST_DIR / f"{EXE_NAME}{exe_suffix}"
    print(f"\nBuild complete: {out_exe}")
    print("Note: To enable Xiaomi MiMo AI, place your `.env` file in the same folder as the .exe.")


if __name__ == "__main__":
    build()
