#!/usr/bin/env python3
"""Generate a local thumbnail for Photoshop / Illustrator / EPS artwork.

The Node side validates that the input is a regular file inside a configured
resource root; this helper only decodes it into a bounded PNG preview.

Strategies (no network access, no GUI automation):
  * PSD / PSB: Pillow's PSD decoder first (embedded merged image), then
    ImageMagick when installed (useful for PSB / 16-bit files Pillow cannot read).
  * AI / EPS: Ghostscript via the libgs runtime copied into this project
    (tools/ghostscript/win32-x64, ctypes), a system gswin64c/gs executable,
    or ImageMagick as a last resort. Nothing is loaded from a GIMP install
    directory and no links/junctions are used.

Output contract: one final stdout line starting with ``LRC_PREVIEW `` followed
by an ASCII JSON object. The PNG is written only when ok=true.
"""
from __future__ import annotations

import argparse
import ctypes
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
from ctypes import POINTER, byref, c_char_p, c_int, c_void_p
from pathlib import Path

MARKER = "LRC_PREVIEW "
MAX_INPUT_BYTES = 1024 * 1024 * 1024
MAX_PIXELS = 160_000_000


def emit(payload: dict) -> None:
    print(MARKER + json.dumps(payload, ensure_ascii=True), flush=True)


def fail(message: str, code: int = 0) -> None:
    emit({"ok": False, "message": message[:300]})
    sys.exit(code)


def find_image_magick() -> str | None:
    found = shutil.which("magick")
    if found:
        return found
    roots = [
        os.environ.get("ProgramFiles", r"C:\Program Files"),
        os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
    ]
    for root in roots:
        if not root:
            continue
        try:
            for entry in sorted(os.listdir(root)):
                if entry.lower().startswith("imagemagick"):
                    exe = os.path.join(root, entry, "magick.exe")
                    if os.path.isfile(exe):
                        return exe
        except OSError:
            pass
    return None


def find_bundled_libgs() -> str | None:
    override = (os.environ.get("LRC_ARTWORK_GS_DLL") or "").strip()
    candidates: list[str] = []
    if override:
        candidates.append(override)
    # Self-contained copy that travels with the project (and with extraResources in packages).
    bundled = Path(__file__).resolve().parent / "ghostscript" / "win32-x64"
    candidates.append(str(bundled / "libgs-10.dll"))
    candidates.extend(sorted(glob.glob(str(bundled / "libgs-*.dll")), reverse=True))
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return None


def raster_use_pillow(src: Path, out: Path, max_size: int) -> dict:
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with Image.open(src) as im:
            im.load()
            return save_normalized(im, out, max_size, "pillow")
    except Exception as exc:  # noqa: BLE001 - surface a short diagnostic to Node
        return {"ok": False, "message": f"Pillow 无法解码该文件：{exc}"}


def raster_use_magick(src: Path, out: Path, max_size: int, magick: str | None) -> dict:
    if not magick:
        return {"ok": False, "message": "本机未找到 ImageMagick"}
    # [0] asks the PSD/PS reader for the first frame/page (the merged composite).
    cmd = [
        magick, "-background", "none", f"{src}[0]", "-set", "option:max_memory", "512MiB",
        "-thumbnail", f"{max_size}x{max_size}>", "-strip", f"PNG32:{out}",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=35, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        return {"ok": False, "message": "ImageMagick 渲染超时"}
    except OSError as exc:
        return {"ok": False, "message": f"ImageMagick 启动失败：{exc}"}
    if proc.returncode != 0 or not out.is_file() or out.stat().st_size == 0:
        err = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip().replace("\r", " ").replace("\n", " ")
        return {"ok": False, "message": f"ImageMagick 无法渲染该文件：{err[:200]}"}
    return {"ok": True, "source": "imagemagick", "png": True}


def raster_use_libgs(src: Path, out: Path, max_size: int) -> dict:
    dll = find_bundled_libgs()
    if not dll:
        return {"ok": False, "message": "未找到随项目附带的 Ghostscript 运行库（tools/ghostscript/win32-x64）"}
    try:
        if hasattr(os, "add_dll_directory"):
            os.add_dll_directory(os.path.dirname(dll))
        lib = ctypes.CDLL(dll)
        lib.gsapi_new_instance.argtypes = [POINTER(c_void_p), c_void_p]
        lib.gsapi_new_instance.restype = c_int
        lib.gsapi_init_with_args.argtypes = [c_void_p, c_int, POINTER(c_char_p)]
        lib.gsapi_init_with_args.restype = c_int
        lib.gsapi_exit.argtypes = [c_void_p]
        lib.gsapi_exit.restype = c_int
        lib.gsapi_delete_instance.argtypes = [c_void_p]
        lib.gsapi_delete_instance.restype = None
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "message": f"加载 Ghostscript 库失败：{exc}"}

    last = "Ghostscript 未生成图像"
    # EPS always needs EPSCrop. Some PDF/AI inputs also accept it, but retry without if it fails.
    variants = [True, False] if src.suffix.lower() == ".ai" else [True]
    for eps_crop in variants:
        try:
            if out.exists():
                out.unlink()
        except OSError:
            pass
        args = ["gs", "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE"]
        if eps_crop:
            args.append("-dEPSCrop")
        args += [
            "-sDEVICE=pngalpha", "-r72", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4",
            "-dFirstPage=1", "-dLastPage=1", f"-sOutputFile={out}", str(src),
        ]
        inst = c_void_p()
        rc_new = lib.gsapi_new_instance(byref(inst), None)
        if rc_new != 0:
            last = f"Ghostscript 初始化失败（{rc_new}）"
            continue
        try:
            arr = (c_char_p * len(args))(*[bytes(a, "utf-8") for a in args])
            rc_init = lib.gsapi_init_with_args(inst, len(args), arr)
            try:
                lib.gsapi_exit(inst)
            except Exception:  # noqa: BLE001
                pass
            if rc_init == 0 and out.is_file() and out.stat().st_size > 0:
                return {"ok": True, "source": "ghostscript-lib", "png": True}
            last = f"Ghostscript 无法渲染该页面（返回码 {rc_init}）"
        finally:
            try:
                lib.gsapi_delete_instance(inst)
            except Exception:  # noqa: BLE001
                pass
    return {"ok": False, "message": last}


def raster_use_gs_exe(src: Path, out: Path, max_size: int) -> dict:
    exes: list[str] = []
    for name in ("gswin64c.exe", "gswin32c.exe", "gs"):
        found = shutil.which(name)
        if found:
            exes.append(found)
    for root in (
        os.environ.get("ProgramFiles", r"C:\Program Files"),
        os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
    ):
        if root:
            for entry in sorted(glob.glob(os.path.join(root, "gs", "*", "bin", "gswin64c.exe")), reverse=True):
                exes.append(entry)
    if not exes:
        return {"ok": False, "message": "系统 PATH 中未找到 gswin64c.exe"}
    last = "Ghostscript 未生成图像"
    exe = exes[0]
    for eps_crop in ([True, False] if src.suffix.lower() == ".ai" else [True]):
        try:
            if out.exists():
                out.unlink()
        except OSError:
            pass
        cmd = [exe, "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE"]
        if eps_crop:
            cmd.append("-dEPSCrop")
        cmd += ["-sDEVICE=pngalpha", "-r72", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4",
                "-dFirstPage=1", "-dLastPage=1", f"-sOutputFile={out}", str(src)]
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=35, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired:
            last = "Ghostscript 渲染超时"
            continue
        except OSError as exc:
            last = f"Ghostscript 启动失败：{exc}"
            continue
        if proc.returncode == 0 and out.is_file() and out.stat().st_size > 0:
            return {"ok": True, "source": "ghostscript-exe", "png": True}
        last = f"Ghostscript 无法渲染该页面（返回码 {proc.returncode}）"
    return {"ok": False, "message": last}


def save_normalized(src_img, out: Path, max_size: int, source: str) -> dict:
    from PIL import Image

    try:
        img = src_img.copy() if hasattr(src_img, "copy") else src_img
        # Flatten unusual CMYK / 16-bit modes into something PNG and browsers handle well.
        if img.mode not in ("RGB", "RGBA", "L", "LA"):
            if img.mode in ("RGBA", "LA", "P", "PA") or "transparency" in getattr(img, "info", {}):
                img = img.convert("RGBA")
            else:
                img = img.convert("RGB")
        img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
        w, h = img.size
        if w <= 0 or h <= 0:
            return {"ok": False, "message": "缩略图为空"}
        out.parent.mkdir(parents=True, exist_ok=True)
        img.save(out, format="PNG", optimize=True)
        return {"ok": True, "width": w, "height": h, "source": source}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "message": f"缩略图后处理失败：{exc}"}


def finish(rendered: dict, out: Path, max_size: int) -> dict:
    if not rendered.get("ok"):
        return rendered
    if rendered.get("png") and rendered.get("source") in ("imagemagick", "ghostscript-lib", "ghostscript-exe"):
        # Normalize rasterizer output to the requested bounds and RGB/RGBA PNG.
        try:
            from PIL import Image
            Image.MAX_IMAGE_PIXELS = MAX_PIXELS
            with Image.open(out) as im:
                im.load()
                tmp = out.with_name(out.name + ".norm.png")
                res = save_normalized(im, tmp, max_size, str(rendered.get("source")))
                if not res.get("ok"):
                    return res
                os.replace(tmp, out)
                return res
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "message": f"渲染结果无法解码：{exc}"}
    return rendered


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--max-size", type=int, default=768)
    ns = parser.parse_args()
    src = Path(ns.input)
    out = Path(ns.output)
    max_size = max(64, min(2048, int(ns.max_size)))
    try:
        if not src.is_file():
            fail("文件不存在")
        if src.stat().st_size > MAX_INPUT_BYTES:
            fail("文件过大，跳过缩略图")
        ext = src.suffix.lower()
        if ext not in (".psd", ".psb", ".ai", ".eps"):
            fail(f"不支持的格式：{ext}")
        magick = find_image_magick()
        rendered: dict
        if ext in (".psd", ".psb"):
            rendered = raster_use_pillow(src, out, max_size)
            if rendered.get("ok"):
                emit(rendered)
                return
            pillow_msg = rendered.get("message", "")
            # Pillow reads 8-bit PSD composites; ImageMagick adds PSB/high-bit handling when installed.
            tmp_out = out
            rendered = raster_use_magick(src, tmp_out, max_size, magick)
            if rendered.get("ok"):
                rendered = finish(rendered, out, max_size)
                if rendered.get("ok"):
                    emit(rendered)
                    return
                rendered = {"ok": False, "message": rendered.get("message", "")}
            rendered.setdefault("message", pillow_msg)
        else:
            # AI (PDF-compatible or EPS-like) / EPS: Ghostscript through GIMP libgs, then gs exe, then magick.
            rendered = raster_use_libgs(src, out, max_size)
            if rendered.get("ok"):
                rendered = finish(rendered, out, max_size)
                if rendered.get("ok"):
                    emit(rendered)
                    return
            gs_lib_msg = rendered.get("message", "")
            rendered = raster_use_gs_exe(src, out, max_size)
            if rendered.get("ok"):
                rendered = finish(rendered, out, max_size)
                if rendered.get("ok"):
                    emit(rendered)
                    return
            gs_exe_msg = rendered.get("message", "")
            rendered = raster_use_magick(src, out, max_size, magick)
            if rendered.get("ok"):
                rendered = finish(rendered, out, max_size)
                if rendered.get("ok"):
                    emit(rendered)
                    return
            rendered = {"ok": False, "message": f"无法生成预览：{gs_lib_msg}；{gs_exe_msg}"}
        emit(rendered)
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        emit({"ok": False, "message": f"缩略图生成失败：{exc}"[:300]})


if __name__ == "__main__":
    main()
