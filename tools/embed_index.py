#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""本机资源管理器 · 本地媒体向量索引 worker。

由 Electron 主进程以独立子进程启动，负责：
  1. 递归扫描 --roots 指定的各项目输出目录中的图片 / 视频 / 音频；
  2. 用 --model 指定的本地 EmbeddingGemma 2 模型目录生成 768 维 L2 归一化向量；
  3. 按项目把向量与增量元数据落盘到 --index-dir；
  4. 按可自定义标签配置（--tags-config，缺省内置 7 标签）给媒体打标签并写 tags.json；
  5. 通过 --progress-file / --state-file 输出 JSON 状态，支持 --pause-file 暂停协议与 SIGTERM 安全退出。

嵌入模式（会自动探测并如实记录在 meta.json / progress.json 的 mode 字段）：
  * multimodal：完整加载 EmbeddingGemma 2（文本 + 图像 + 音频编码器）。
      设备默认自动选择：torch 带 CUDA 且空闲显存 ≥2200MB 时用 GPU（Turing/sm75 用 FP16，Ampere+ 优先 BF16，
      按空闲显存自适应批大小 1/2/4/6），否则用优化 CPU（float32、8 线程、batch=2）；GPU 加载/运行 OOM 自动回退 CPU。
      可用环境变量覆盖：EMBED_INDEX_DEVICE=auto|cuda|cpu、EMBED_INDEX_MIN_GPU_MB、
      EMBED_INDEX_GPU_BATCH、EMBED_INDEX_CPU_BATCH、EMBED_INDEX_CPU_THREADS。
      - 图片：直接把图片路径交给模型（<|image|> 占位符）；
      - WAV 音频：用 scipy/wave 解码为单声道 16kHz float32，再以 AudioDict 形式交给模型（<|audio|>）；
      - 视频：运行环境缺少 torchcodec / librosa 时无法解码视频帧 → 降级为文本嵌入（文件名 + 所在文件夹）；
      - 非 WAV 音频（mp3/flac/...）：无解码库 → 降级为文本嵌入。
  * text：多模态加载失败时的兜底模式，只加载文本编码器（禁用 vision_config / audio_config）；
      文本 = 文件名 + 所在文件夹 + PNG 内嵌 prompt/workflow 元数据（截取前 1000 字符）。

落盘格式（--index-dir 下每个项目一个子目录）：
  <index-dir>/<project>/meta.json     增量索引元数据（relPath → size/mtime/kind/method）
  <index-dir>/<project>/vectors.jsonl 每行一个 JSON：
      {"project","relPath","path","kind","mtime","size","method","vector":[768 个 float]}
  <index-dir>/<project>/tags.json     真实媒体标签（可自定义标签原型余弦相似度 top1，阈值默认 0.28）：
      {"byPath": {relPath: ["#人物"]}, "counts": {"#人物": n, ...},
       "updatedAt": ms, "method": "...", "threshold": 0.28, "labels": [...], "configHash": "...",
       "root": "<绝对 root>", "pathBase": "relPath", "signatures": {...}}
      说明：byPath 键与 meta.json files / vectors.jsonl 的 relPath 同口径（相对 root，正斜杠）；
      绝对路径 = root + "/" + relPath。未达阈值的条目为空数组（不打标）。
      再次运行且文件未变、method/threshold 不变时复用旧标签，不重复计算；无变化不重写 tags.json。
  <index-dir>/_summary.json           全局摘要（mode/dim/各项目条数/时间）

暂停协议：
  每处理一个文件前后检查 --pause-file 是否存在；存在则写 state="paused"，
  每 0.5s 轮询一次，直到 pause 文件被删除后继续（不退出进程）。
  SIGTERM / Ctrl+C 时写 state="stopped" 并安全退出。

CLI 示例：
  <python> tools/embed_index.py \
    --pause-file <File> --progress-file <File> --state-file <File> --index-dir <Dir> \
    --roots "<项目ID>=<输出目录>;<项目ID>=<输出目录>" \
    --model "<本地 EmbeddingGemma 2 模型目录>"

标签配置（--tags-config <json>，可选）：
  {"threshold": 0.28, "tags": [{"label": "#人物", "prototype": "画面主体人物、人像、肖像、角色", "group": "visual"}, ...]}
  group ∈ visual | audio；visual 标签只与图片/视频条目比较，audio 标签只与音频条目比较；
  不传 / 文件不存在时使用内置 7 标签默认定义（#人物 #物品 #动物 #风景 #场景 visual；#音乐 #音效 audio）。
  原型文本编码使用模型 README 的对称分类前缀：`task: classification | query: <prototype>`；
  图片/音频直接输入，不加前缀。

重新打标模式（--retag-only）：
  不扫描新文件、不重新编码媒体，只读取已落盘的 vectors.jsonl（+ meta.json）与当前标签配置重算 tags.json；
  配置（标签集合 / 原型文本摘要 / 分组 / 阈值）变化会触发该项目全量重算标签（仅向量点积，不重编码媒体）；
  无索引的项目跳过；仍响应 --pause-file，结束后写 state=done。
  阈值优先级：环境变量 EMBED_INDEX_TAG_THRESHOLD > CLI --threshold > 配置 threshold > 0.28。
"""
from __future__ import annotations

import argparse
import gc
import hashlib
import json
import math
import os
import signal
import stat
import subprocess
import sys
import time
import traceback
from typing import Any

import numpy as np

DIM = 768
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi"}
AUDIO_EXTS = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".opus"}
AUDIO_EMBED_MAX_SECONDS = 30  # 各设备共用的音频时长上限，避免单文件耗时过长
MTIME_TOLERANCE_SECONDS = 1e-4  # 与 electron/index-watch.cts 的 mtime 容差保持一致

# ===== 真实媒体标签（EmbeddingGemma 2 文本原型 + 向量余弦相似度，按维度每维取 top1） =====
# 默认分类体系来自 data/media-taxonomy.json（多维度：图片/视频 visual 7 维，音频 audio 5 维）；
# 可被 --tags-config 覆盖标签集合 / 原型 / 分组 / 维度 / 阈值。
# 注意：实测图片/音频向量与文本原型的余弦相似度整体偏高（约 0.55~0.80），
# 0.28 阈值在实测样本上几乎不会过滤（可用 --threshold 或 EMBED_INDEX_TAG_THRESHOLD 调高）。
DEFAULT_TAG_THRESHOLD = 0.28
DEFAULT_DIMENSION_BY_GROUP = {"visual": "主体", "audio": "音频类别"}


def _load_builtin_taxonomy() -> dict[str, Any] | None:
    """读取仓库/打包目录里的单一份分类体系 data/media-taxonomy.json。"""
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    candidates = [
        os.path.join(base, "data", "media-taxonomy.json"),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "media-taxonomy.json"),
    ]
    for p in candidates:
        if not os.path.exists(p):
            continue
        try:
            with open(p, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict) and isinstance(loaded.get("tags"), list) and loaded["tags"]:
                return loaded
        except Exception as e:  # noqa: BLE001
            print(f"[embed_index] 读取默认分类体系失败 {p}: {e!r}", file=sys.stderr)
    return None


DEFAULT_TAGS_CONFIG: dict[str, Any] = _load_builtin_taxonomy() or {
    "threshold": DEFAULT_TAG_THRESHOLD,
    "dimensions": [
        {"name": "主体", "group": "visual", "order": 1},
        {"name": "音频类别", "group": "audio", "order": 1},
    ],
    "tags": [
        {"label": "#人物", "prototype": "画面主体人物、人像、肖像、角色", "group": "visual", "dimension": "主体"},
        {"label": "#物品", "prototype": "物品、产品、家具、工具、器物特写", "group": "visual", "dimension": "主体"},
        {"label": "#动物", "prototype": "动物、宠物、卡通动物角色", "group": "visual", "dimension": "主体"},
        {"label": "#风景", "prototype": "自然风景、山水、天空、户外景色", "group": "visual", "dimension": "主体"},
        {"label": "#音乐", "prototype": "音乐、旋律、配乐、背景音乐、演奏", "group": "audio", "dimension": "音频类别"},
        {"label": "#音效", "prototype": "短促音效、点击、提示音、环境声、转场声", "group": "audio", "dimension": "音频类别"},
    ],
}
TAG_METHOD_BASE = "embeddinggemma2-text-prototype@768d-per-dimension-top1-classification-prefix"
CLASSIFICATION_PREFIX = "task: classification | query: "


def load_tags_config(config_path: str | None) -> tuple[list[dict[str, str]], list[dict[str, Any]], float]:
    """读取并校验分类配置；缺省/不存在/无有效标签时回退内置分类体系。"""
    raw: Any = DEFAULT_TAGS_CONFIG
    if config_path and os.path.exists(config_path):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                raw = loaded
            else:
                print(f"[embed_index] tags-config 根应为对象，已回退默认标签: {config_path}", file=sys.stderr)
        except Exception as e:  # noqa: BLE001
            print(f"[embed_index] tags-config 读取失败，已回退默认标签: {e!r}", file=sys.stderr)
    elif config_path:
        print(f"[embed_index] tags-config 不存在，使用内置默认标签: {config_path}", file=sys.stderr)

    default_thr = DEFAULT_TAG_THRESHOLD
    raw_thr = raw.get("threshold") if isinstance(raw, dict) else None
    if isinstance(raw_thr, (int, float)) and np.isfinite(raw_thr):
        default_thr = float(raw_thr)

    dimensions: list[dict[str, Any]] = []
    raw_dims = raw.get("dimensions") if isinstance(raw, dict) else None
    if isinstance(raw_dims, list):
        for item in raw_dims:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            group = str(item.get("group") or "visual").strip().lower()
            if not name or group not in ("visual", "audio"):
                continue
            if any(d["name"] == name and d["group"] == group for d in dimensions):
                continue
            order_raw = item.get("order")
            order = int(order_raw) if isinstance(order_raw, (int, float)) and np.isfinite(order_raw) else len(dimensions) + 1
            dimensions.append({
                "name": name,
                "group": group,
                "order": order,
                "description": str(item.get("description") or "").strip(),
            })

    tags: list[dict[str, str]] = []
    seen: set[str] = set()
    raw_tags = raw.get("tags") if isinstance(raw, dict) else None
    if isinstance(raw_tags, list):
        for item in raw_tags:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or "").strip()
            proto = str(item.get("prototype") or "").strip()
            group = str(item.get("group") or "visual").strip().lower()
            if not label or not proto or group not in ("visual", "audio"):
                print(f"[embed_index] 忽略无效标签配置项: {item!r}", file=sys.stderr)
                continue
            if label in seen:
                print(f"[embed_index] 忽略重复标签: {label}", file=sys.stderr)
                continue
            seen.add(label)
            default_dim = DEFAULT_DIMENSION_BY_GROUP.get(group, "主体")
            dimension = str(item.get("dimension") or default_dim).strip()[:40] or default_dim
            if not any(d["name"] == dimension and d["group"] == group for d in dimensions):
                dimensions.append({"name": dimension, "group": group, "order": 99, "description": "自定义维度"})
            tags.append({"label": label, "prototype": proto, "group": group, "dimension": dimension})
    if not tags:
        tags = [
            {
                "label": str(t["label"]),
                "prototype": str(t["prototype"]),
                "group": str(t.get("group") or "visual"),
                "dimension": str(t.get("dimension") or DEFAULT_DIMENSION_BY_GROUP.get(str(t.get("group") or "visual"), "主体")),
            }
            for t in DEFAULT_TAGS_CONFIG["tags"]
        ]
        dimensions = []
        default_thr = DEFAULT_TAG_THRESHOLD
    return tags, dimensions, default_thr


def resolve_threshold(cli_threshold: float | None, config_threshold: float | None) -> float:
    """阈值优先级：环境变量 EMBED_INDEX_TAG_THRESHOLD > CLI --threshold > 配置 threshold > 0.28。"""
    def _valid(v: Any) -> float | None:
        if isinstance(v, (int, float)) and not isinstance(v, bool) and np.isfinite(v):
            return max(0.0, min(1.0, float(v)))
        return None

    env_raw = os.environ.get("EMBED_INDEX_TAG_THRESHOLD")
    if env_raw is not None and env_raw.strip() != "":
        try:
            env_val = _valid(float(env_raw))
            if env_val is not None:
                return env_val
        except ValueError:
            print(f"[embed_index] 环境变量 EMBED_INDEX_TAG_THRESHOLD 非法，已忽略: {env_raw!r}", file=sys.stderr)
    cli_val = _valid(cli_threshold)
    if cli_val is not None:
        return cli_val
    cfg_val = _valid(config_threshold)
    if cfg_val is not None:
        return cfg_val
    return DEFAULT_TAG_THRESHOLD


def tags_config_meta(tags: list[dict[str, str]], threshold: float) -> tuple[list[str], str]:
    """返回 (labels 列表, 配置摘要 sha1[:16])；摘要覆盖标签/原型/分组/维度与阈值。"""
    labels = [t["label"] for t in tags]
    canonical = json.dumps(
        {
            "tags": [[t["label"], t["prototype"], t["group"], t.get("dimension", "")] for t in tags],
            "threshold": round(float(threshold), 6),
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return labels, hashlib.sha1(canonical.encode("utf-8")).hexdigest()[:16]

_stop_requested = False


def now_ms() -> int:
    return int(time.time() * 1000)


def env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    """读取整数环境变量并夹紧范围；非法值回退默认值并记录日志。"""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, min(maximum, int(raw)))
    except ValueError:
        print(f"[embed_index] 环境变量 {name} 非法（应为整数），使用默认值 {default}: {raw!r}", file=sys.stderr)
        return default


def gpu_free_memory_mb() -> int | None:
    """读取 NVIDIA 驱动报告的真实空闲显存（Windows WDDM 下比 torch.cuda.mem_get_info 更可靠）。"""
    kwargs: dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "timeout": 3,
        "check": False,
    }
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            **kwargs,
        )
        if proc.returncode != 0:
            return None
        values = [int(float(x.strip())) for x in (proc.stdout or "").splitlines() if x.strip()]
        return min(values) if values else None
    except Exception:
        return None


def is_cuda_oom_error(exc: BaseException) -> bool:
    """识别 CUDA/显存不足异常，用于自动回退 CPU，而不是把图片降级成文本嵌入。"""
    try:
        import torch

        if isinstance(exc, torch.cuda.OutOfMemoryError):
            return True
    except Exception:
        pass
    text = str(exc).lower()
    return ("out of memory" in text) and any(word in text for word in ("cuda", "cudnn", "gpu", "vram", "driver"))


def replace_with_retry(src: str, dst: str, attempts: int = 10) -> None:
    """Windows 上读方短暂占用目标文件时 os.replace 会 PermissionError；短退避重试避免丢进度。"""
    delay = 0.01
    for attempt in range(attempts):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt + 1 >= attempts:
                raise
            time.sleep(delay)
            delay = min(0.2, delay * 1.6)


def atomic_write_json(path: str, data: Any) -> None:
    """原子写 JSON：先写同目录 .tmp 再 os.replace，避免读方看到半个文件。"""
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.flush()
        os.fsync(f.fileno())
    replace_with_retry(tmp, path)


def atomic_write_text(path: str, text: str) -> None:
    """原子写文本文件（vectors.jsonl 使用）。"""
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    replace_with_retry(tmp, path)


class StatusWriter:
    """把同一份状态 JSON 同时写入 progress-file 与 state-file（原子写）。"""

    def __init__(self, progress_file: str, state_file: str | None):
        self.progress_file = progress_file
        self.state_file = state_file
        self.mode = "text"
        self.last_payload: dict[str, Any] | None = None

    def write(self, state: str, indexed: int, total: int, message: str, mode: str | None = None) -> dict[str, Any]:
        if mode is not None:
            self.mode = mode
        payload = {
            "state": state,
            "indexed": int(indexed),
            "total": int(total),
            "message": message,
            "updatedAt": now_ms(),
            "mode": self.mode,
        }
        self.last_payload = payload
        try:
            if self.progress_file:
                atomic_write_json(self.progress_file, payload)
            if self.state_file:
                atomic_write_json(self.state_file, payload)
        except Exception:
            # 状态写失败不应中断索引本身
            print(f"[embed_index] 状态写入失败: {traceback.format_exc()}", file=sys.stderr)
        return payload


def parse_roots(spec: str) -> list[tuple[str, str]]:
    """解析 "project=dir;project2=dir2"（分号分隔；目录不存在跳过并打印警告）。"""
    roots: list[tuple[str, str]] = []
    for part in (spec or "").split(";"):
        part = part.strip()
        if not part or "=" not in part:
            continue
        name, path = part.split("=", 1)
        name = name.strip()
        path = path.strip().strip('"').strip("'")
        if not name or not path:
            continue
        if not os.path.isdir(path):
            print(f"[embed_index] 跳过不存在的根目录: {name}={path}", file=sys.stderr)
            continue
        roots.append((name, path))
    return roots


def kind_of(ext: str) -> str | None:
    ext = ext.lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext in VIDEO_EXTS:
        return "video"
    if ext in AUDIO_EXTS:
        return "audio"
    return None


def mtime_close(previous: Any, current: Any, tolerance: float = MTIME_TOLERANCE_SECONDS) -> bool:
    """按与 watcher 一致的浮点容差比较 mtime（秒）；非数字/非有限值一律视为不相等。"""
    if isinstance(previous, bool) or isinstance(current, bool):
        return False
    if not isinstance(previous, (int, float)) or not isinstance(current, (int, float)):
        return False
    prev = float(previous)
    now = float(current)
    if not (math.isfinite(prev) and math.isfinite(now)):
        return False
    return abs(prev - now) <= tolerance


def _norm_root_for_compare(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        return ""
    try:
        return os.path.normcase(os.path.abspath(value.strip()))
    except (OSError, ValueError):
        return ""


def meta_root_matches(meta: Any, root: str) -> bool:
    """meta.root 为空保持旧行为（视为匹配）；非空时按 abspath + normcase 比较。"""
    meta_root = meta.get("root") if isinstance(meta, dict) else None
    if not isinstance(meta_root, str) or not meta_root.strip():
        return True
    previous = _norm_root_for_compare(meta_root)
    current = _norm_root_for_compare(root)
    return bool(previous) and bool(current) and previous == current


def scan_root(root: str) -> list[dict[str, Any]]:
    """递归扫描一个根目录，返回媒体文件列表（跳过隐藏目录/隐藏文件/.index.json/符号链接文件）。"""
    items: list[dict[str, Any]] = []
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for fn in sorted(filenames):
            if fn.startswith(".") or fn == ".index.json":
                continue
            k = kind_of(os.path.splitext(fn)[1])
            if k is None:
                continue
            full = os.path.join(dirpath, fn)
            try:
                st = os.lstat(full)
            except OSError:
                continue
            if not stat.S_ISREG(st.st_mode):
                # 不跟随符号链接/ junction，避免索引根目录外的目标。
                continue
            rel = os.path.relpath(full, root).replace("\\", "/")
            items.append({
                "relPath": rel,
                "path": full,
                "kind": k,
                "size": int(st.st_size),
                "mtime": float(st.st_mtime),
            })
    items.sort(key=lambda x: x["relPath"].lower())
    return items


def extract_png_text(path: str, limit: int = 1000) -> str:
    """从 PNG 的 tEXt/iTXt 元数据（prompt / workflow）提取提示词文本，截取前 limit 字符。"""
    if not path.lower().endswith(".png"):
        return ""
    try:
        from PIL import Image
        with Image.open(path) as im:
            info = getattr(im, "info", {}) or {}
            chunks: list[str] = []
            for key in ("prompt", "workflow"):
                v = info.get(key)
                if isinstance(v, str) and v.strip():
                    chunks.append(f"{key}: {v.strip()}")
            text = " ".join(chunks)
            return text[:limit]
    except Exception:
        return ""


def build_text_for_file(path: str, rel_path: str, kind: str) -> str:
    """文本降级嵌入的输入：文件名 + 所在文件夹 +（图片时）PNG 内嵌提示词元数据。"""
    parts = [os.path.basename(path), os.path.dirname(rel_path).replace("/", " ")]
    meta = extract_png_text(path)
    if meta:
        parts.append(meta)
    text = " | ".join(p for p in parts if p)
    return text[:1500]


def l2_normalize(vec: np.ndarray) -> np.ndarray:
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm > 0 and np.isfinite(norm):
        arr = arr / norm
    return arr.astype(np.float32)


class Embedder:
    """封装 EmbeddingGemma 2 的加载与各模态嵌入；优先安全使用 CUDA FP16，失败自动回退 CPU。"""

    def __init__(self, model_dir: str):
        self.model_dir = model_dir
        self.model = None
        self.mode = "text"
        self.device = "cpu"
        self.dtype_name = "float32"
        self.note = ""
        self.batch_size = 1
        self.gpu_free_mb: int | None = None

    def _cpu_batch_size(self) -> int:
        return env_int("EMBED_INDEX_CPU_BATCH", 2, 1, 16)

    def _release_model(self) -> None:
        self.model = None
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
        except Exception:
            pass

    def _choose_device(self) -> tuple[str, str, int]:
        """返回 (device, dtype, batch_size)。
        EMBED_INDEX_DEVICE=auto（默认）|cuda|cpu；auto 仅在空闲显存足够时上 GPU，避免和 ComfyUI 等应用抢爆显存。"""
        import torch

        cpu_choice = ("cpu", "float32", self._cpu_batch_size())
        requested = os.environ.get("EMBED_INDEX_DEVICE", "auto").strip().lower()
        if requested not in ("auto", "cuda", "cpu"):
            print(f"[embed_index] EMBED_INDEX_DEVICE 非法，按 auto 处理: {requested!r}", file=sys.stderr)
            requested = "auto"
        if requested == "cpu":
            return cpu_choice
        if not torch.cuda.is_available():
            if requested == "cuda":
                print("[embed_index] 指定使用 CUDA 但当前 torch.cuda 不可用，回退 CPU", file=sys.stderr)
            return cpu_choice
        free_mb = gpu_free_memory_mb()
        self.gpu_free_mb = free_mb
        min_free_mb = env_int("EMBED_INDEX_MIN_GPU_MB", 2200, 512, 65536)
        if requested == "auto" and free_mb is not None and free_mb < min_free_mb:
            print(
                f"[embed_index] GPU 空闲显存 {free_mb}MB 低于安全阈值 {min_free_mb}MB，使用 CPU 避免 OOM",
                file=sys.stderr,
            )
            return cpu_choice
        major, _minor = torch.cuda.get_device_capability(0)
        # RTX 2080 Ti（Turing/sm75）不支持原生 bf16，用 FP16 才能拿到 Tensor Core 与低显存占用。
        dtype_name = "bfloat16" if major >= 8 and torch.cuda.is_bf16_supported() else "float16"
        override = env_int("EMBED_INDEX_GPU_BATCH", 0, 0, 32)
        if override > 0:
            batch_size = override
        elif free_mb is None:
            batch_size = 1
        elif free_mb >= 5500:
            batch_size = 6
        elif free_mb >= 3800:
            batch_size = 4
        elif free_mb >= 2500:
            batch_size = 2
        else:
            batch_size = 1
        return "cuda", dtype_name, batch_size

    def _load_on(self, device: str, dtype_name: str, batch_size: int) -> None:
        import torch
        from sentence_transformers import SentenceTransformer

        self.device = device
        self.dtype_name = dtype_name
        self.batch_size = max(1, int(batch_size))
        if device == "cpu":
            try:
                torch.set_num_threads(env_int("EMBED_INDEX_CPU_THREADS", 8, 1, 64))
            except Exception as e:  # noqa: BLE001
                print(f"[embed_index] 设置 CPU 线程数失败，沿用默认: {e!r}", file=sys.stderr)
        dtype = getattr(torch, dtype_name)

        # 1) 尝试完整多模态（不禁用 vision/audio）
        force_text = os.environ.get("EMBED_INDEX_FORCE_TEXT", "") == "1"
        if force_text:
            multimodal_err = "forced text mode by EMBED_INDEX_FORCE_TEXT=1"
        else:
            try:
                t0 = time.time()
                self.model = SentenceTransformer(
                    self.model_dir,
                    model_kwargs={"dtype": dtype},
                    device=device,
                )
                self.mode = "multimodal"
                self.note = f"full multimodal loaded in {time.time() - t0:.1f}s on {self.device}/{self.dtype_name}"
                if device == "cuda":
                    self.note += f" batch={self.batch_size} vram_alloc={torch.cuda.memory_allocated() / 1048576:.0f}MB"
                else:
                    self.note += f" batch={self.batch_size} threads={torch.get_num_threads()}"
                return
            except Exception as e:  # noqa: BLE001
                print(f"[embed_index] 多模态加载失败，降级文本模式: {e!r}", file=sys.stderr)
                multimodal_err = repr(e)
                if device == "cuda" and is_cuda_oom_error(e):
                    self._release_model()
                    raise RuntimeError(f"CUDA 显存不足，无法加载多模态模型: {e!r}") from e
                self._release_model()
        try:
            self._release_model()
            t0 = time.time()
            self.model = SentenceTransformer(
                self.model_dir,
                config_kwargs={"vision_config": None, "audio_config": None},
                model_kwargs={"dtype": dtype},
                device=device,
            )
            self.mode = "text"
            self.note = (
                f"text-only fallback ({multimodal_err}); loaded in {time.time() - t0:.1f}s "
                f"on {self.device}/{self.dtype_name}"
            )
            return
        except Exception as e:  # noqa: BLE001
            self._release_model()
            raise RuntimeError(f"模型加载失败（多模态与文本模式均失败）: {e!r}") from e

    def load(self) -> None:
        device, dtype_name, batch_size = self._choose_device()
        import torch

        if device == "cuda":
            print(
                f"[embed_index] CUDA 设备 {torch.cuda.get_device_name(0)} dtype={dtype_name} "
                f"batch={batch_size} free_vram={self.gpu_free_mb}MB",
                file=sys.stderr,
            )
        try:
            self._load_on(device, dtype_name, batch_size)
        except Exception as first_err:  # noqa: BLE001
            if device != "cuda":
                raise
            print(f"[embed_index] CUDA 加载不可用，回退 CPU: {first_err!r}", file=sys.stderr)
            self._release_model()
            self._load_on("cpu", "float32", self._cpu_batch_size())
            self.note += f" (CUDA 加载失败已回退 CPU: {str(first_err)[:160]})"
        print(f"[embed_index] {self.note}", file=sys.stderr)

    def fallback_to_cpu(self, reason: str) -> None:
        """运行中发生 CUDA OOM 时卸载 GPU 模型并在 CPU 上继续，保证图片仍以真实 image 方法编码。"""
        if self.device == "cpu":
            return
        self._release_model()
        self._load_on("cpu", "float32", self._cpu_batch_size())
        self.note += f" (CUDA 运行时不足已回退 CPU: {str(reason)[:160]})"
        print(f"[embed_index] {self.note}", file=sys.stderr)

    def _encode(self, inputs: Any) -> np.ndarray:
        import torch

        with torch.inference_mode():
            vec = self.model.encode(inputs, normalize_embeddings=True, show_progress_bar=False)
        return l2_normalize(vec)

    def embed_text(self, text: str) -> np.ndarray:
        return self._encode(text)

    def embed_classification_text(self, text: str) -> np.ndarray:
        """按 README 的对称分类任务前缀编码文本（原型与文本降级媒体共用同一口径）。"""
        return self._encode(CLASSIFICATION_PREFIX + text)

    def embed_classification_texts(self, texts: list[str]) -> np.ndarray:
        """按对称分类前缀批量编码原型文本，返回 L2 归一化 (N, DIM) 矩阵。"""
        import torch

        if not texts:
            return np.zeros((0, DIM), dtype=np.float32)
        prefixed = [CLASSIFICATION_PREFIX + t for t in texts]
        with torch.inference_mode():
            vecs = self.model.encode(
                prefixed, normalize_embeddings=True, batch_size=16, show_progress_bar=False,
            )
        arr = np.asarray(vecs, dtype=np.float32)
        if arr.ndim == 1:
            arr = arr.reshape(1, -1)
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (arr / norms).astype(np.float32)

    def embed_image(self, path: str) -> np.ndarray:
        return self._encode({"text": "<|image|>", "image": [path]})

    def embed_images(self, paths: list[str]) -> np.ndarray:
        """批量编码图片；一次前向/小批次摊薄 GPU 启动与 Python/预处理开销。返回 (N, DIM) float32。"""
        import torch

        if not paths:
            return np.zeros((0, DIM), dtype=np.float32)
        inputs = [{"text": "<|image|>", "image": [p]} for p in paths]
        with torch.inference_mode():
            vecs = self.model.encode(
                inputs,
                normalize_embeddings=True,
                batch_size=max(1, self.batch_size),
                show_progress_bar=False,
            )
        arr = np.asarray(vecs, dtype=np.float32)
        if arr.ndim == 1:
            if len(paths) != 1:
                raise RuntimeError(f"批量编码返回形状异常: {arr.shape}（输入 {len(paths)} 张）")
            arr = arr.reshape(1, -1)
        if arr.shape[0] != len(paths):
            raise RuntimeError(f"批量编码返回数量异常: {arr.shape[0]} != {len(paths)}")
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (arr / norms).astype(np.float32)

    def embed_audio_wav(self, path: str, max_seconds: float = AUDIO_EMBED_MAX_SECONDS) -> np.ndarray:
        """解码 WAV 为单声道 16kHz float32，再交给多模态模型的音频编码器。"""
        from scipy.io import wavfile

        sr, data = wavfile.read(path)
        arr = np.asarray(data)
        if arr.dtype == np.int16:
            arr = arr.astype(np.float32) / 32768.0
        elif arr.dtype == np.int32:
            arr = arr.astype(np.float32) / 2147483648.0
        elif arr.dtype == np.uint8:
            arr = (arr.astype(np.float32) - 128.0) / 128.0
        else:
            arr = arr.astype(np.float32)
        if arr.ndim > 1:
            arr = arr.mean(axis=1)
        if sr != 16000:
            n_out = max(1, int(round(len(arr) * 16000.0 / sr)))
            idx = np.linspace(0, len(arr) - 1, n_out)
            arr = np.interp(idx, np.arange(len(arr)), arr).astype(np.float32)
        arr = arr[: int(16000 * max_seconds)]
        return self._encode({"text": "<|audio|>", "audio": [{"array": arr, "sampling_rate": 16000}]})


def wait_if_paused(pause_file: str, status: StatusWriter, indexed: int, total: int, message: str) -> bool:
    """若 pause 文件存在：写 paused 并每 0.5s 轮询等待其消失。返回 False 表示收到停止信号。"""
    if not pause_file or not os.path.exists(pause_file):
        return True
    status.write("paused", indexed, total, f"已暂停：{message}")
    while os.path.exists(pause_file):
        if _stop_requested:
            return False
        time.sleep(0.5)
    if _stop_requested:
        return False
    status.write("running", indexed, total, message)
    return True


def load_project_index(index_dir: str, project: str) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """读取某项目的 meta.json 与 vectors.jsonl，返回 (meta, vectors_by_relpath)。"""
    pdir = os.path.join(index_dir, project)
    meta: dict[str, Any] = {}
    vectors: dict[str, dict[str, Any]] = {}
    meta_path = os.path.join(pdir, "meta.json")
    if os.path.exists(meta_path):
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                meta = loaded
        except Exception:
            meta = {}
    vec_path = os.path.join(pdir, "vectors.jsonl")
    if os.path.exists(vec_path):
        try:
            with open(vec_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    if isinstance(rec, dict) and isinstance(rec.get("relPath"), str):
                        vectors[rec["relPath"]] = rec
        except Exception:
            vectors = {}
    return meta, vectors


def load_project_index_for_root(
    index_dir: str,
    project: str,
    root: str,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, dict[str, Any]]]:
    """按当前 root 载入增量基线；meta.root 非空且不匹配时丢弃旧文件记录与旧向量。"""
    meta, vectors = load_project_index(index_dir, project)
    if meta_root_matches(meta, root):
        old_files: dict[str, Any] = meta.get("files") if isinstance(meta.get("files"), dict) else {}
        return meta, old_files, vectors
    return meta, {}, {}


def project_index_is_current(
    index_dir: str,
    project: str,
    root: str,
    items: list[dict[str, Any]],
    method: str,
    threshold: float,
    labels: list[str],
    config_hash: str,
) -> bool:
    """判断某项目是否已完整编码且标签可全部复用；用于无变化时零模型加载快速收尾。"""
    meta, vectors = load_project_index(index_dir, project)
    if not meta_root_matches(meta, root):
        return False
    old_files = meta.get("files") if isinstance(meta.get("files"), dict) else {}
    existing_rels = {it["relPath"] for it in items}
    if set(vectors.keys()) != existing_rels:
        return False
    for it in items:
        rel = it["relPath"]
        prev = old_files.get(rel)
        rec = vectors.get(rel)
        if not (
            isinstance(prev, dict)
            and prev.get("size") == it["size"]
            and prev.get("kind") == it["kind"]
            and mtime_close(prev.get("mtime"), it["mtime"])
            and isinstance(rec, dict)
            and rec.get("size") == it["size"]
            and mtime_close(rec.get("mtime"), it["mtime"])
            and rec.get("kind") == it["kind"]
            and len(rec.get("vector") or []) == DIM
        ):
            return False
    tags_path = os.path.join(index_dir, project, "tags.json")
    if not os.path.exists(tags_path):
        return False
    try:
        with open(tags_path, "r", encoding="utf-8") as f:
            existing = json.load(f)
    except Exception:
        return False
    if not isinstance(existing, dict):
        return False
    if not (
        existing.get("method") == method
        and existing.get("threshold") == threshold
        and existing.get("configHash") == config_hash
        and existing.get("labels") == labels
        and meta_root_matches(existing, root)
    ):
        return False
    by_path = existing.get("byPath")
    signatures = existing.get("signatures")
    if not isinstance(by_path, dict) or not isinstance(signatures, dict):
        return False
    if set(by_path.keys()) != existing_rels or set(signatures.keys()) != existing_rels:
        return False
    label_set = set(labels)
    for rel, rec in vectors.items():
        prev_tags = by_path.get(rel)
        sig = f"{rec.get('mtime')}:{rec.get('size')}"
        if not (
            isinstance(prev_tags, list)
            and signatures.get(rel) == sig
            and all(isinstance(t, str) and t in label_set for t in prev_tags)
        ):
            return False
    return True


def save_project_index(index_dir: str, project: str, meta: dict[str, Any], vectors: dict[str, dict[str, Any]]) -> None:
    """把 meta.json 与 vectors.jsonl 原子写回项目索引目录。"""
    pdir = os.path.join(index_dir, project)
    os.makedirs(pdir, exist_ok=True)
    lines = []
    for rel in sorted(vectors.keys(), key=str.lower):
        rec = vectors[rel]
        lines.append(json.dumps(rec, ensure_ascii=False, separators=(",", ":")))
    atomic_write_text(os.path.join(pdir, "vectors.jsonl"), "\n".join(lines) + ("\n" if lines else ""))
    atomic_write_json(os.path.join(pdir, "meta.json"), meta)


def append_vector_records(index_dir: str, project: str, records: list[dict[str, Any]]) -> None:
    """增量追加向量记录（每批一次 write+fsync），避免每张图重写并 fsync 整个 vectors.jsonl。
    再次加载时同一 relPath 的后写记录覆盖旧记录；项目结束时 save_project_index 会压缩去重。"""
    if not records:
        return
    pdir = os.path.join(index_dir, project)
    os.makedirs(pdir, exist_ok=True)
    path = os.path.join(pdir, "vectors.jsonl")
    need_newline = False
    if os.path.exists(path) and os.path.getsize(path) > 0:
        with open(path, "rb") as f:
            f.seek(-1, os.SEEK_END)
            need_newline = f.read(1) != b"\n"
    payload = "".join(
        json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n" for rec in records
    )
    with open(path, "ab") as f:
        f.write((b"\n" if need_newline else b"") + payload.encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())


def vector_record(project: str, item: dict[str, Any], vec: np.ndarray, method: str) -> dict[str, Any]:
    return {
        "project": project,
        "relPath": item["relPath"],
        "path": item["path"],
        "kind": item["kind"],
        "mtime": item["mtime"],
        "size": item["size"],
        "method": method,
        "vector": [round(float(x), 6) for x in vec.tolist()],
    }


def build_tag_matrices(
    embedder: "Embedder",
    tags: list[dict[str, str]],
) -> dict[str, tuple[list[str], list[str], np.ndarray]]:
    """把当前标签配置的原型文本批量编码成矩阵（按 visual / audio 分组）；返回 (labels, dimensions, matrix)。
    原型文本使用对称分类前缀 `task: classification | query: <prototype>`。"""
    result: dict[str, tuple[list[str], list[str], np.ndarray]] = {}
    for group in ("visual", "audio"):
        group_tags = [t for t in tags if t.get("group") == group]
        labels = [t["label"] for t in group_tags]
        default_dim = DEFAULT_DIMENSION_BY_GROUP.get(group, "主体")
        dims = [str(t.get("dimension") or default_dim) for t in group_tags]
        if labels:
            mat = embedder.embed_classification_texts([t["prototype"] for t in group_tags])
        else:
            mat = np.zeros((0, DIM), dtype=np.float32)
        result[group] = (labels, dims, mat)
    return result


def classify_tag(rec: dict[str, Any], matrices: dict[str, tuple[list[str], list[str], np.ndarray]], threshold: float) -> list[str]:
    """按条目模态选候选标签组（图片/视频→visual；音频→audio），在**每个分类维度内**取余弦相似度 top1；
    每维最高分 < threshold 则该维度不打标；返回多维标签列表（每维最多 1 个）。"""
    group = "audio" if rec.get("kind") == "audio" else "visual"
    labels, dims, mat = matrices[group]
    if not labels or mat.shape[0] == 0:
        return []
    vec = np.asarray(rec.get("vector") or [], dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    if norm <= 0 or not np.isfinite(norm):
        return []
    sims = mat @ (vec / norm)
    by_dim: dict[str, list[int]] = {}
    for i, d in enumerate(dims):
        by_dim.setdefault(d, []).append(i)
    out: list[str] = []
    for indexes in by_dim.values():
        best = max(indexes, key=lambda i: float(sims[i]))
        if float(sims[best]) >= threshold:
            out.append(labels[best])
    return out


def update_project_tags(
    index_dir: str,
    project: str,
    root: str,
    vectors: dict[str, dict[str, Any]],
    embedder: "Embedder",
    tags: list[dict[str, str]],
    labels: list[str],
    threshold: float,
    method: str,
    config_hash: str,
    cache: dict[str, Any],
) -> dict[str, Any]:
    """为项目生成/增量更新 tags.json。

    tags.json 结构：
      {
        "byPath": { relPath: ["#人物"] },      # 键 = 相对项目 root 的 relPath（正斜杠），
                                                # 与 meta.json files / vectors.jsonl 的 relPath 同口径；
                                                # 绝对路径 = root + "/" + relPath（见 root 字段）。
        "counts": {"#人物": 12, ...},           # 当前配置所有标签均出现（含 0）
        "updatedAt": <ms>,
        "method": "embeddinggemma2-text-prototype@768d-top1-classification-prefix-cfg-<hash8>",
        "threshold": 0.28,
        "labels": ["#人物", ...],              # 当前配置标签列表（有序）
        "configHash": "<sha1[:16]>",            # 标签集合/原型/分组的配置摘要
        "root": "<项目绝对 root>",
        "pathBase": "relPath",
        "signatures": { relPath: "mtime:size" }  # 增量复用依据（文件未变则不重新算标签）
      }
    再次运行时，配置（method/threshold/labels/configHash）相同且 signatures 未变的条目直接复用旧标签；
    配置变化（标签集合/原型文本摘要/分组/阈值）会触发该项目全量重算标签（仅向量点积，不重编码媒体）；
    若没有新条目/删除/配置变化，则不重写 tags.json（updatedAt 保持不变）。
    """
    pdir = os.path.join(index_dir, project)
    tags_path = os.path.join(pdir, "tags.json")
    existing: dict[str, Any] | None = None
    if os.path.exists(tags_path):
        try:
            with open(tags_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                existing = loaded
        except Exception:
            existing = None

    old_by: dict[str, Any] = {}
    old_sig: dict[str, Any] = {}
    label_set = set(labels)
    config_same = bool(
        existing
        and existing.get("method") == method
        and existing.get("threshold") == threshold
        and existing.get("configHash") == config_hash
        and existing.get("labels") == labels
        and meta_root_matches(existing, root)
    )
    if existing and config_same:
        if isinstance(existing.get("byPath"), dict):
            old_by = existing["byPath"]
        if isinstance(existing.get("signatures"), dict):
            old_sig = existing["signatures"]

    by_path: dict[str, list[str]] = {}
    signatures: dict[str, str] = {}
    computed = 0
    reused = 0
    matrices: dict[str, tuple[list[str], list[str], np.ndarray]] | None = None
    if cache.get("configHash") == config_hash:
        matrices = cache.get("matrices")

    for rel in sorted(vectors.keys(), key=str.lower):
        rec = vectors[rel]
        sig = f"{rec.get('mtime')}:{rec.get('size')}"
        prev = old_by.get(rel)
        if (
            isinstance(prev, list)
            and old_sig.get(rel) == sig
            and all(isinstance(t, str) and t in label_set for t in prev)
        ):
            by_path[rel] = list(prev)
            signatures[rel] = sig
            reused += 1
            continue
        if matrices is None:
            matrices = build_tag_matrices(embedder, tags)
            cache["matrices"] = matrices
            cache["configHash"] = config_hash
        by_path[rel] = classify_tag(rec, matrices, threshold)
        signatures[rel] = sig
        computed += 1

    counts = {label: 0 for label in labels}
    for entry_tags in by_path.values():
        for t in entry_tags:
            counts[t] = counts.get(t, 0) + 1

    old_rels = set(old_by.keys())
    new_rels = set(by_path.keys())
    changed = (
        existing is None
        or computed > 0
        or not config_same
        or existing.get("method") != method
        or existing.get("threshold") != threshold
        or existing.get("labels") != labels
        or existing.get("configHash") != config_hash
        or not meta_root_matches(existing, root)
        or old_rels != new_rels
    )
    if changed:
        payload = {
            "byPath": by_path,
            "counts": counts,
            "updatedAt": now_ms(),
            "method": method,
            "threshold": threshold,
            "labels": labels,
            "configHash": config_hash,
            "root": root,
            "pathBase": "relPath",
            "signatures": signatures,
        }
        atomic_write_json(tags_path, payload)
    return {"computed": computed, "reused": reused, "written": changed, "counts": counts}


def main() -> int:
    global _stop_requested

    ap = argparse.ArgumentParser(description="本机资源管理器 · 本地媒体向量索引 worker")
    ap.add_argument("--pause-file", required=True)
    ap.add_argument("--progress-file", required=True)
    ap.add_argument("--state-file", required=True)
    ap.add_argument("--index-dir", required=True)
    ap.add_argument("--roots", required=True, help="分号分隔的项目=目录列表")
    ap.add_argument("--model", required=True, help="EmbeddingGemma 2 模型目录")
    ap.add_argument("--tags-config", default=None, help="标签配置 JSON 路径（缺省用内置 7 标签）")
    ap.add_argument("--retag-only", action="store_true", help="不重新编码媒体，仅用已有向量 + 当前标签配置重算 tags.json")
    ap.add_argument("--threshold", type=float, default=None, help="标签相似度阈值（覆盖配置；环境变量 EMBED_INDEX_TAG_THRESHOLD 最高优先）")
    args = ap.parse_args()

    tags, _dimensions, cfg_threshold = load_tags_config(args.tags_config)
    effective_threshold = resolve_threshold(args.threshold, cfg_threshold)
    labels, config_hash = tags_config_meta(tags, effective_threshold)
    tag_method = f"{TAG_METHOD_BASE}-cfg-{config_hash[:8]}"

    def _on_signal(signum, _frame):
        global _stop_requested
        _stop_requested = True
        print(f"[embed_index] 收到信号 {signum}，准备安全退出", file=sys.stderr)

    try:
        signal.signal(signal.SIGTERM, _on_signal)
        signal.signal(signal.SIGINT, _on_signal)
    except Exception:
        pass

    status = StatusWriter(args.progress_file, args.state_file)
    os.makedirs(args.index_dir, exist_ok=True)
    roots = parse_roots(args.roots)

    if args.retag_only:
        candidates: list[tuple[str, str, dict[str, Any], dict[str, dict[str, Any]]]] = []
        for name, root in roots:
            meta, vectors = load_project_index(args.index_dir, name)
            if not vectors:
                continue
            candidates.append((name, str(meta.get("root") or root), meta, vectors))
        total_retag = sum(len(v) for _, _, _, v in candidates)
        if not candidates:
            status.write("done", 0, 0, "重新打标完成：没有已索引项目可重算", mode="retag")
            print("[embed_index] retag-only: 没有已索引项目", file=sys.stderr)
            return 0
        status.write("running", 0, total_retag, "重新打标模式：正在加载 EmbeddingGemma 2 模型…", mode="retag")
        embedder = Embedder(args.model)
        try:
            embedder.load()
        except Exception as e:  # noqa: BLE001
            status.write("error", 0, total_retag, f"模型加载失败: {e}", mode="retag")
            print(f"[embed_index] 模型加载失败: {e}", file=sys.stderr)
            return 1
        status.write(
            "running", 0, total_retag,
            f"重新打标：模型就绪（{embedder.mode} · {embedder.device}/{embedder.dtype_name}），阈值 {effective_threshold:g}",
            mode="retag",
        )
        print(f"[embed_index] retag-only: {len(candidates)} 个项目 / {total_retag} 条向量, threshold={effective_threshold:g}, labels={labels}", file=sys.stderr)
        processed_retag = 0
        retag_cache: dict[str, Any] = {"matrices": None}
        for project, root, _meta, vectors in candidates:
            if _stop_requested:
                break
            if not wait_if_paused(
                args.pause_file, status, processed_retag, total_retag, f"重新打标 {project}",
            ):
                break
            tag_info = update_project_tags(
                args.index_dir, project, root, vectors, embedder,
                tags, labels, effective_threshold, tag_method, config_hash, retag_cache,
            )
            processed_retag += len(vectors)
            status.write(
                "running", processed_retag, total_retag,
                f"已重新打标 {project}（computed={tag_info['computed']} reused={tag_info['reused']}）",
                mode="retag",
            )
            print(
                f"[embed_index] retag tags {project}: computed={tag_info['computed']} "
                f"reused={tag_info['reused']} written={tag_info['written']} counts={tag_info['counts']}",
                file=sys.stderr,
            )
        if _stop_requested:
            status.write("stopped", processed_retag, total_retag, "收到终止信号，已安全退出", mode="retag")
            return 0
        status.write(
            "done", processed_retag, total_retag,
            f"重新打标完成（{len(candidates)} 个项目，阈值 {effective_threshold:g}）",
            mode="retag",
        )
        print(f"[embed_index] retag-only done: projects={len(candidates)} vectors={processed_retag}", file=sys.stderr)
        return 0

    scanned: list[tuple[str, str, list[dict[str, Any]]]] = []
    total = 0
    for name, root in roots:
        items = scan_root(root)
        scanned.append((name, root, items))
        total += len(items)

    if all(
        project_index_is_current(
            args.index_dir, name, root, items,
            tag_method, effective_threshold, labels, config_hash,
        )
        for name, root, items in scanned
    ):
        status.write("done", total, total, f"索引已是最新（{total} 项，无需重新编码或加载模型）", mode="cached")
        print(f"[embed_index] up-to-date: {total} items, skipped model load", file=sys.stderr)
        return 0

    status.write("running", 0, total, "正在加载 EmbeddingGemma 2 模型…", mode="text")
    embedder = Embedder(args.model)
    try:
        embedder.load()
    except Exception as e:  # noqa: BLE001
        status.write("error", 0, total, f"模型加载失败: {e}", mode="text")
        print(f"[embed_index] 模型加载失败: {e}", file=sys.stderr)
        return 1

    mode = embedder.mode
    status.write("running", 0, total, f"模型就绪（{mode} · {embedder.device}/{embedder.dtype_name}）", mode=mode)
    print(f"[embed_index] {embedder.note}", file=sys.stderr)

    processed = 0
    summary_projects: dict[str, dict[str, Any]] = {}
    errors: list[dict[str, str]] = []
    tag_cache: dict[str, Any] = {"matrices": None}

    for project, root, items in scanned:
        _meta, old_files, vectors = load_project_index_for_root(args.index_dir, project, root)
        new_files: dict[str, Any] = {}
        # 只保留仍存在的文件（被删除的文件从向量库剔除）
        existing_rels = {it["relPath"] for it in items}
        vectors = {k: v for k, v in vectors.items() if k in existing_rels}
        pending_images: list[dict[str, Any]] = []

        def persist_results(results: list[tuple[dict[str, Any], np.ndarray, str]]) -> None:
            """提交一批已编码条目：内存索引 + 追加 JSONL（不重写整份历史）+ meta + 进度。"""
            nonlocal processed
            if not results:
                return
            records: list[dict[str, Any]] = []
            for item_i, vec_i, method_i in results:
                if vec_i.shape[0] != DIM:
                    raise RuntimeError(f"向量维度异常: {vec_i.shape} (期望 {DIM})")
                rel_i = item_i["relPath"]
                records.append(vector_record(project, item_i, vec_i, method_i))
                vectors[rel_i] = records[-1]
                new_files[rel_i] = {
                    "size": item_i["size"],
                    "mtime": item_i["mtime"],
                    "kind": item_i["kind"],
                    "method": method_i,
                }
                processed += 1
            append_vector_records(args.index_dir, project, records)
            meta_out = {
                "project": project,
                "root": root,
                "model": args.model,
                "dim": DIM,
                "mode": mode,
                "device": embedder.device,
                "dtype": embedder.dtype_name,
                "note": embedder.note,
                "updatedAt": now_ms(),
                "files": new_files,
            }
            atomic_write_json(os.path.join(args.index_dir, project, "meta.json"), meta_out)
            last_item, _last_vec, last_method = results[-1]
            status.write("running", processed, total, f"已索引 {project}/{last_item['relPath']} ({last_method})", mode=mode)

        def encode_single(item_i: dict[str, Any], rel_i: str) -> tuple[np.ndarray | None, str]:
            method_i = "text"
            vec_i: np.ndarray | None = None
            try:
                if embedder.mode == "multimodal" and item_i["kind"] == "image":
                    vec_i = embedder.embed_image(item_i["path"])
                    method_i = "image"
                elif embedder.mode == "multimodal" and item_i["kind"] == "audio" and item_i["path"].lower().endswith(".wav"):
                    vec_i = embedder.embed_audio_wav(item_i["path"])
                    method_i = "audio"
                else:
                    text = build_text_for_file(item_i["path"], rel_i, item_i["kind"])
                    vec_i = embedder.embed_text(text)
                    method_i = "text" if embedder.mode == "text" else "text-fallback"
            except Exception as e:  # noqa: BLE001
                if embedder.device == "cuda" and is_cuda_oom_error(e):
                    print(f"[embed_index] CUDA OOM，回退 CPU 后重试 {project}/{rel_i}: {e!r}", file=sys.stderr)
                    try:
                        embedder.fallback_to_cpu(f"encode {rel_i}: {e}")
                        return encode_single(item_i, rel_i)
                    except Exception as fe:  # noqa: BLE001
                        errors.append({"project": project, "relPath": rel_i, "error": f"CUDA OOM CPU fallback failed: {fe!r}"})
                # 单文件编码失败 → 文本降级重试
                errors.append({"project": project, "relPath": rel_i, "error": repr(e)})
                try:
                    text = build_text_for_file(item_i["path"], rel_i, item_i["kind"])
                    vec_i = embedder.embed_text(text)
                    method_i = "text-fallback"
                except Exception as e2:  # noqa: BLE001
                    errors.append({"project": project, "relPath": rel_i, "error": f"text fallback failed: {e2!r}"})
                    vec_i = None
            return vec_i, method_i

        def flush_pending() -> None:
            """GPU/CPU 图片小批次编码；失败时逐张降级重试，CUDA OOM 先切回 CPU 重新编码。"""
            if not pending_images:
                return
            batch = pending_images[:]
            pending_images.clear()
            try:
                vecs = embedder.embed_images([it["path"] for it in batch])
                results = [
                    (it, np.asarray(vecs[idx], dtype=np.float32), "image")
                    for idx, it in enumerate(batch)
                ]
                persist_results(results)
                return
            except Exception as e:  # noqa: BLE001
                print(
                    f"[embed_index] 批量图片编码失败，逐张重试（{len(batch)} 张）: {e!r}",
                    file=sys.stderr,
                )
                if embedder.device == "cuda" and is_cuda_oom_error(e):
                    try:
                        embedder.fallback_to_cpu(f"batch encode OOM: {e}")
                    except Exception as fe:  # noqa: BLE001
                        errors.append({"project": project, "relPath": "<batch>", "error": f"CUDA OOM CPU fallback failed: {fe!r}"})
            for it in batch:
                rel_i = it["relPath"]
                vec_i, method_i = encode_single(it, rel_i)
                if vec_i is None:
                    processed += 1
                    status.write("running", processed, total, f"索引失败已跳过 {project}/{rel_i}", mode=mode)
                    continue
                persist_results([(it, vec_i, method_i)])

        for item in items:
            if pending_images and (_stop_requested or os.path.exists(args.pause_file)):
                flush_pending()
            if _stop_requested:
                break
            if not wait_if_paused(args.pause_file, status, processed, total, f"处理 {project}/{item['relPath']}"):
                break
            rel = item["relPath"]
            prev = old_files.get(rel)
            unchanged = (
                isinstance(prev, dict)
                and prev.get("size") == item["size"]
                and prev.get("kind") == item["kind"]
                and mtime_close(prev.get("mtime"), item["mtime"])
                and rel in vectors
                and vectors[rel].get("kind") == item["kind"]
                and len(vectors[rel].get("vector") or []) == DIM
            )
            if unchanged:
                new_files[rel] = prev
                processed += 1
                status.write("running", processed, total, f"跳过已索引 {project}/{rel}", mode=mode)
                continue

            if embedder.mode == "multimodal" and item["kind"] == "image":
                pending_images.append(item)
                if len(pending_images) >= max(1, embedder.batch_size):
                    flush_pending()
                continue
            if pending_images:
                flush_pending()
            vec, method = encode_single(item, rel)
            if vec is None:
                processed += 1
                status.write("running", processed, total, f"索引失败已跳过 {project}/{rel}", mode=mode)
                continue
            persist_results([(item, vec, method)])

        if pending_images:
            flush_pending()

        if _stop_requested:
            break

        meta_out = {
            "project": project,
            "root": root,
            "model": args.model,
            "dim": DIM,
            "mode": mode,
            "device": embedder.device,
            "dtype": embedder.dtype_name,
            "note": embedder.note,
            "updatedAt": now_ms(),
            "files": new_files,
        }
        save_project_index(args.index_dir, project, meta_out, vectors)
        # 索引完成后用同一模型生成/增量更新真实媒体标签（tags.json）
        tag_info = update_project_tags(
            args.index_dir, project, root, vectors, embedder,
            tags, labels, effective_threshold, tag_method, config_hash, tag_cache,
        )
        print(
            f"[embed_index] tags {project}: computed={tag_info['computed']} "
            f"reused={tag_info['reused']} written={tag_info['written']} counts={tag_info['counts']}",
            file=sys.stderr,
        )
        summary_projects[project] = {
            "root": root,
            "count": len(vectors),
            "mode": mode,
            "tags": tag_info,
        }

    if _stop_requested:
        status.write("stopped", processed, total, "收到终止信号，已安全退出", mode=mode)
        return 0

    # 写入全局摘要
    try:
        atomic_write_json(os.path.join(args.index_dir, "_summary.json"), {
            "model": args.model,
            "dim": DIM,
            "mode": mode,
            "device": embedder.device,
            "dtype": embedder.dtype_name,
            "updatedAt": now_ms(),
            "total": total,
            "processed": processed,
            "projects": summary_projects,
            "errors": errors[:50],
        })
    except Exception:
        pass

    msg = f"索引完成（{mode}）" + (f"，{len(errors)} 个文件有错误" if errors else "")
    status.write("done", processed, total, msg, mode=mode)
    print(f"[embed_index] done: processed={processed}/{total} mode={mode} errors={len(errors)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    _exit_code = 1
    try:
        _exit_code = main()
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        try:
            # 尽量留下 error 状态
            argv = sys.argv
            if "--progress-file" in argv and "--state-file" in argv:
                pf = argv[argv.index("--progress-file") + 1]
                sf = argv[argv.index("--state-file") + 1]
                StatusWriter(pf, sf).write("error", 0, 0, f"未捕获异常: {traceback.format_exc()[-500:]}")
        except Exception:
            pass
        _exit_code = 1
    # 模型（torch）退出清理在 CPU 上可能耗时数秒；所有落盘均为 fsync + 原子写，直接 _exit 快速退出。
    try:
        sys.stdout.flush()
        sys.stderr.flush()
    except Exception:
        pass
    os._exit(_exit_code)
