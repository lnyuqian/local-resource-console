# -*- coding: utf-8 -*-
"""分析 ComfyUI 工作流 JSON（UI 格式 nodes[] 与 API 格式 class_type），
按节点类型 + 文件名给工作流打多标签，输出侧车文件 data/workflow-tags.json。

只读源工作流目录，不回写 ComfyUI 文件。
用法: python tools/classify_workflows.py --src <工作流目录> [--out FILE]
      也可用环境变量 LRC_WORKFLOW_SRC 指定工作流目录（--src 优先）。
      未提供目录时直接报错退出；默认输出到仓库内 data/workflow-tags.json。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time

DEFAULT_SRC = os.environ.get("LRC_WORKFLOW_SRC", "").strip()
DEFAULT_OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "workflow-tags.json")

# 每类标签的节点类型正则（不区分大小写）
NODE_RULES = {
    "放大工作流": [
        r"upscale", r"seedvr", r"supir", r"tiled.*diffusion", r"高清",
    ],
    "编辑工作流": [
        r"qwen.*edit", r"kontext", r"ideogram46", r"inpaint", r"outpaint",
        r"setlatentnoisemask", r"drawmaskonimage", r"loadimagemask", r"masktoimage",
        r"comfly_flux_kontext", r"referenceLatent", r"rembg", r"birefnet",
        r"imageedit", r"editmodel",
    ],
    "图生图": [
        r"^vaeencode$", r"^vaeencodeforinpaint$", r"img2img",
    ],
    "文生图": [
        r"^emptylatentimage", r"^emptysd3latentimage", r"^emptyflux", r"^emptyaesthetic",
        r"^emptysdxl", r"^emptylatent", r"text2image",
    ],
}

# 文件名关键字补充（正则不区分大小写）
NAME_RULES = {
    "放大工作流": r"放大|超分|高清|upscale|高清修复|4x|2x",
    "编辑工作流": r"编辑|edit|重绘|局部|inpaint|kontext|换背景|抠图|抠背景|抠像|去背景|换装|消除|去水印|扩图|outpaint|磨皮|打光|精修|细节强化",
    "图生图": r"图生图|img2img|image.?to.?image|参考图|垫图|双图|参考生图",
    "文生图": r"文生图|text2img|text.?to.?image|文转图|文生",
}

# 视频/音频等额外标签（如命中则补充，不参与上面的四类判定）
EXTRA_RULES = {
    "视频工作流": [r"WanVideo|WanImage|LoadWanVideo|WanVAE|WanModel|LightX2V|HunyuanVideo|LTXVideo|VHS_|SaveVideo|VideoCombine|AnimateDiff|ImageToVideo|Wan2|SVD|视频|首尾帧|帧|MiniMax|sora|veo[0-9]|t2v|i2v|h3"],
    "音频工作流": [r"Audio|TTS|语音|音频|音效|Sound"],
    "姿态/控制": [r"ControlNet|AnyAngleStudio|AnyAngleOptional|OpenPose|Pose|DepthAnything|姿态|线稿|多角度"],
}

TAG_ORDER = ["文生图", "图生图", "编辑工作流", "放大工作流", "视频工作流", "音频工作流", "姿态/控制", "未分类"]


def load_nodes(path: str):
    """返回 (format, [node_type...], node_count)。无法解析时抛异常。"""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    types = []
    if isinstance(data, dict) and isinstance(data.get("nodes"), list):
        for n in data["nodes"]:
            if not isinstance(n, dict):
                continue
            types.append(str(n.get("type") or ""))
        return "ui", types, len(types)
    if isinstance(data, dict):
        for v in data.values():
            if isinstance(v, dict):
                types.append(str(v.get("class_type") or ""))
        return "api", types, len(types)
    return "unknown", types, 0


def match_any(patterns, text):
    return any(re.search(p, text, re.I) for p in patterns)


def classify(filename: str, types: list[str]):
    types_joined = "\n".join(types)
    name = filename.lower()
    tags, evidence = [], {}
    for tag in ["文生图", "图生图", "编辑工作流", "放大工作流"]:
        node_hits = sorted({t for t in types if match_any(NODE_RULES[tag], t)})
        name_hit = bool(re.search(NAME_RULES[tag], filename, re.I))
        if node_hits or name_hit:
            tags.append(tag)
            ev = []
            if node_hits:
                ev.append("nodes=" + ",".join(node_hits[:6]))
            if name_hit:
                ev.append("name")
            evidence[tag] = ev
    # 额外标签仅在有明确节点/文件名证据时追加
    for tag, pats in EXTRA_RULES.items():
        node_hits = sorted({t for t in types if any(re.search(p, t, re.I) for p in pats)})
        name_hit = any(re.search(p, filename, re.I) for p in pats)
        if node_hits or name_hit:
            tags.append(tag)
            ev = []
            if node_hits:
                ev.append("nodes=" + ",".join(node_hits[:4]))
            if name_hit:
                ev.append("name")
            evidence[tag] = ev
    return tags, evidence


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=DEFAULT_SRC, help="ComfyUI 工作流目录（缺省读取环境变量 LRC_WORKFLOW_SRC）")
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()

    if not args.src:
        print("错误：未指定工作流目录，请使用 --src DIR 或设置环境变量 LRC_WORKFLOW_SRC", file=sys.stderr)
        return 2
    if not os.path.isdir(args.src):
        print(f"错误：工作流目录不存在或无法访问：{args.src}", file=sys.stderr)
        return 2

    files = sorted(f for f in os.listdir(args.src) if f.lower().endswith(".json") and not f.startswith(".index"))
    workflows = []
    errors = []
    for fn in files:
        p = os.path.join(args.src, fn)
        try:
            fmt, types, n = load_nodes(p)
            tags, evidence = classify(fn, types)
            if not tags:
                tags = ["未分类"]
            workflows.append({
                "file": fn,
                "format": fmt,
                "nodeCount": n,
                "tags": tags,
                "evidence": evidence,
                "size": os.path.getsize(p),
                "mtime": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(os.path.getmtime(p))),
            })
        except Exception as e:  # noqa: BLE001
            errors.append({"file": fn, "error": str(e)})

    counts = {t: 0 for t in TAG_ORDER}
    for w in workflows:
        for t in w["tags"]:
            counts[t] = counts.get(t, 0) + 1
    order = {t: i for i, t in enumerate(TAG_ORDER)}
    workflows.sort(key=lambda w: w["file"])

    out = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "source": args.src,
        "total": len(workflows),
        "errors": errors,
        "tagCounts": counts,
        "workflows": workflows,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    # 控制台摘要写到 stderr（避免 GBK 编码问题时丢信息）
    summary = {"total": len(workflows), "errors": len(errors), "tagCounts": counts}
    try:
        print(json.dumps(summary, ensure_ascii=False))
    except Exception:
        print(json.dumps(summary, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
