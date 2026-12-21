#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""本机资源管理器 · 语义查询文本编码常驻服务。

由 Electron 主进程 spawn 后复用：stdin/stdout 逐行 JSON，模型只加载一次。
启动后先输出 ready；之后支持 ping 与 encode。stdout 只写协议 JSON 行，
模型/依赖库的日志与进度条统一导向 stderr。

协议：
  -> {"id": 1, "op": "ping"}
  <- {"id": 1, "ok": true, "pong": true}
  -> {"id": 2, "op": "encode", "query": "城市夜景"}
  <- {"id": 2, "ok": true, "vector": [768 个 float]}

查询固定使用 EmbeddingGemma 2 的检索任务前缀：
  task: search result | query: <query>
编码走 embed_index.Embedder 的纯文本模式（cpu/float32），不触碰 GPU 探测。
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
import queue
import re
import signal
import sys
import threading
import time
import traceback
from collections import OrderedDict
from typing import Any, TextIO

DIM = 768
SEARCH_QUERY_PREFIX = "task: search result | query: "
CACHE_MAX = 64
_EOF = object()

# 仅用于坏 JSON 的尽力恢复：行首是对象且 id 字段可完整解出时，把响应关联到该 id。
_PARTIAL_ID_RE = re.compile(
    r'^\s*\{\s*"id"\s*:\s*("(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)'
)


def _reconfigure_utf8(stream: TextIO | None, newline: str | None = None) -> TextIO | None:
    """把 Python 文本流改为 UTF-8；不支持 reconfigure 时退回 TextIOWrapper。"""
    if stream is None:
        return None
    try:
        stream.reconfigure(encoding="utf-8", errors="strict", newline=newline)
        return stream
    except (AttributeError, ValueError, io.UnsupportedOperation):
        buffer = getattr(stream, "buffer", None)
        if buffer is None:
            return stream
        try:
            return io.TextIOWrapper(buffer, encoding="utf-8", errors="strict", newline=newline)
        except (ValueError, io.UnsupportedOperation):
            return stream


def _error_message(exc: BaseException, limit: int = 2000) -> str:
    """把异常压成单行、限长的 error 文本（只用于 JSON 字段，不放 traceback）。"""
    text = " ".join((str(exc).strip() or repr(exc)).split())
    if len(text) > limit:
        text = text[:limit] + "..."
    return text


def _is_valid_id(value: Any) -> bool:
    """id 只允许字符串或有限数字；bool 不是合法 id。"""
    if isinstance(value, bool):
        return False
    if isinstance(value, (str, int)):
        return True
    if isinstance(value, float):
        return math.isfinite(value)
    return False


def _recover_id_from_bad_json(line: str) -> Any:
    """坏 JSON 中若行首 id 可明确解出，则返回它；否则返回 None。"""
    match = _PARTIAL_ID_RE.match(line)
    if not match:
        return None
    try:
        value = json.loads(match.group(1))
    except (TypeError, ValueError):
        return None
    return value if _is_valid_id(value) else None


class ProtocolOutput:
    """独占原始 stdout 的协议输出器。

    启动时先复制原始 stdout 的 fd 供协议写入，再把 fd 1 重定向到 stderr，
    同时把 sys.stdout 指向 sys.stderr。这样即使第三方库绕过 Python 的
    sys.stdout 直接写 fd 1，也不会污染协议流。
    """

    def __init__(self, stream: TextIO, original_stdout: TextIO | None = None) -> None:
        self._stream = stream
        self._original_stdout = original_stdout

    @classmethod
    def take_over_stdout(cls) -> "ProtocolOutput":
        original = _reconfigure_utf8(sys.stdout, newline="\n")
        if original is None:
            raise RuntimeError("stdout 不可用")
        original.flush()
        protocol_stream: TextIO = original
        saved_fd: int | None = None
        try:
            stdout_fd = original.fileno()
            stderr_fd = sys.stderr.fileno() if sys.stderr is not None else None
            if stderr_fd is not None:
                saved_fd = os.dup(stdout_fd)
                if hasattr(os, "set_inheritable"):
                    os.set_inheritable(saved_fd, False)
                protocol_stream = os.fdopen(
                    saved_fd,
                    "w",
                    encoding="utf-8",
                    errors="strict",
                    newline="\n",
                )
                saved_fd = None  # 已交给 protocol_stream 管理
                os.dup2(stderr_fd, stdout_fd)
        except (AttributeError, OSError, TypeError, ValueError, io.UnsupportedOperation):
            if saved_fd is not None:
                try:
                    os.close(saved_fd)
                except OSError:
                    pass
            # 失败发生在 fdopen 前：protocol_stream 仍是 original，可继续用；
            # 失败发生在 fdopen 后：protocol_stream 已独立，保持使用新流即可。
        sys.stdout = sys.stderr
        return cls(protocol_stream, original)

    def emit(self, payload: dict[str, Any]) -> bool:
        """写一行 JSON 并 flush；对端已关闭管道时返回 False（不抛异常）。"""
        try:
            line = json.dumps(
                payload,
                ensure_ascii=True,
                separators=(",", ":"),
                allow_nan=False,
            )
        except (TypeError, ValueError) as exc:
            line = json.dumps(
                {"id": None, "ok": False, "error": f"response serialization failed: {exc}"},
                ensure_ascii=True,
                separators=(",", ":"),
            )
        try:
            self._stream.write(line + "\n")
            self._stream.flush()
            return True
        except (BrokenPipeError, OSError, ValueError):
            return False


class QueryEncoder:
    """查询文本 → 768 维 L2 归一化向量的编码器，带最多 64 条的 query LRU 缓存。"""

    def __init__(
        self,
        embedder: Any,
        prefix: str = SEARCH_QUERY_PREFIX,
        cache_size: int = CACHE_MAX,
    ) -> None:
        self._embedder = embedder
        self._prefix = prefix
        self._cache_size = max(0, int(cache_size))
        self._cache: OrderedDict[str, list[float]] = OrderedDict()

    def _encode_query(self, query: str) -> list[float]:
        """真正执行一次文本编码、维度/范数校验与定点化（不查缓存）。"""
        import numpy as np

        # 复用 embed_index.Embedder 的文本编码通路；检索前缀由本服务统一拼接。
        vector = self._embedder.embed_text(self._prefix + query)
        arr = np.asarray(vector, dtype=np.float64).reshape(-1)
        if arr.size != DIM:
            raise RuntimeError(f"向量维度异常: {arr.size} != {DIM}")
        if not bool(np.all(np.isfinite(arr))):
            raise RuntimeError("向量包含非有限值")
        norm = float(np.linalg.norm(arr))
        if not math.isfinite(norm) or norm <= 0.0:
            raise RuntimeError("向量范数为 0 或非有限值")
        if abs(norm - 1.0) > 1e-5:
            arr = arr / norm
        # 保留 6 位小数控制 IPC 体积；归一化误差量级约 1e-7 ~ 1e-5。
        return [round(float(x), 6) for x in arr]

    def warmup(self) -> None:
        """在输出 ready 前预热一次前向，避免首次查询承担图/编译器冷启动开销。"""
        self._encode_query("warmup")

    def encode(self, query: str) -> list[float]:
        cached = self._cache.get(query)
        if cached is not None:
            self._cache.move_to_end(query)
            return list(cached)

        values = self._encode_query(query)

        if self._cache_size > 0:
            self._cache[query] = values
            self._cache.move_to_end(query)
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)
        return list(values)


def _handle_request_line(encoder: QueryEncoder, raw_line: str) -> dict[str, Any]:
    """处理一行请求并返回响应对象；任何坏请求都只转成 ok=false，不抛给主循环。"""
    line = raw_line.lstrip("\ufeff")
    try:
        request = json.loads(line)
    except (TypeError, ValueError, RecursionError) as exc:
        recovered_id = _recover_id_from_bad_json(line)
        msg = getattr(exc, "msg", str(exc))
        return {"id": recovered_id, "ok": False, "error": f"JSON 解析失败: {msg}"}

    if not isinstance(request, dict):
        return {"id": None, "ok": False, "error": "请求必须是 JSON 对象"}

    request_id = request.get("id")
    if not _is_valid_id(request_id):
        return {"id": None, "ok": False, "error": "缺少或非法的 id（须为字符串或有限数字）"}

    op = request.get("op")
    if op == "ping":
        return {"id": request_id, "ok": True, "pong": True}
    if op != "encode":
        return {"id": request_id, "ok": False, "error": f"未知 op: {op!r}"}

    query = request.get("query")
    if not isinstance(query, str) or not query.strip():
        return {"id": request_id, "ok": False, "error": "query 必须是非空字符串"}

    try:
        vector = encoder.encode(query)
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc(file=sys.stderr)
        return {"id": request_id, "ok": False, "error": f"编码失败: {_error_message(exc)}"}
    return {"id": request_id, "ok": True, "vector": vector}


def _configure_environment() -> None:
    """在 import/load 之前固定文本模式与 CPU 默认值，并关闭库噪声。"""
    os.environ["EMBED_INDEX_FORCE_TEXT"] = "1"
    if not os.environ.get("EMBED_INDEX_DEVICE", "").strip():
        os.environ["EMBED_INDEX_DEVICE"] = "cpu"
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    os.environ["TRANSFORMERS_VERBOSITY"] = "error"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"


def _install_signal_handlers(stop_event: threading.Event) -> None:
    """SIGTERM（以及 Windows 的 SIGBREAK）只置停止标志，由主循环干净退出。"""

    def _request_stop(_signum: int, _frame: Any) -> None:
        stop_event.set()

    for name in ("SIGTERM", "SIGBREAK"):
        sig = getattr(signal, name, None)
        if sig is None:
            continue
        try:
            signal.signal(sig, _request_stop)
        except (ValueError, OSError):
            # 非主线程或平台不支持该信号时忽略；EOF 路径仍然可用。
            pass


def _pump_stdin(inbox: "queue.Queue[Any]") -> None:
    """daemon 读线程：读取 stdin 行送入队列，EOF 时投递哨兵。

    用读线程 + 队列轮询，信号处理器只需设置 Event，主线程无需从阻塞 read 中
    被强行打断；因此 SIGTERM / Ctrl+C 也能以退出码 0 收尾。
    """
    try:
        if sys.stdin is not None:
            for line in sys.stdin:
                inbox.put(line)
    except KeyboardInterrupt:
        pass
    except Exception as exc:  # noqa: BLE001
        print(f"[semantic_query] stdin 读取失败: {exc!r}", file=sys.stderr, flush=True)
    finally:
        inbox.put(_EOF)


def _serve(output: ProtocolOutput, encoder: QueryEncoder, stop_event: threading.Event) -> None:
    """主服务循环：逐行处理直到 EOF、管道关闭或收到停止信号。"""
    inbox: "queue.Queue[Any]" = queue.Queue()
    reader = threading.Thread(
        target=_pump_stdin,
        args=(inbox,),
        name="semantic-query-stdin",
        daemon=True,
    )
    reader.start()

    while not stop_event.is_set():
        try:
            raw_line = inbox.get(timeout=0.2)
        except queue.Empty:
            continue
        if raw_line is _EOF:
            break
        if not isinstance(raw_line, str):
            continue
        response = _handle_request_line(encoder, raw_line)
        if not output.emit(response):
            break


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="semantic_query.py",
        description="常驻 stdin/stdout JSON Lines 语义查询编码服务（EmbeddingGemma 2 文本塔）。",
    )
    parser.add_argument("--model", required=True, help="本地 EmbeddingGemma 2 模型目录")
    parser.add_argument(
        "--prefix",
        default=SEARCH_QUERY_PREFIX,
        help="查询任务前缀（默认: %(default)r）",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    # argparse 的 -h 在上面已经正常输出；之后接管 stdout，保证协议流纯净。
    _reconfigure_utf8(sys.stdin, newline=None)
    if sys.stderr is not None:
        _reconfigure_utf8(sys.stderr, newline="\n")
    output = ProtocolOutput.take_over_stdout()

    stop_event = threading.Event()
    _install_signal_handlers(stop_event)
    _configure_environment()

    print(f"[semantic_query] loading... model={args.model}", file=sys.stderr, flush=True)
    started = time.perf_counter()
    try:
        tools_dir = os.path.dirname(os.path.abspath(__file__))
        if tools_dir not in sys.path:
            sys.path.insert(0, tools_dir)
        from embed_index import Embedder

        embedder = Embedder(args.model)
        embedder.load()
        load_seconds = time.perf_counter() - started
        print(f"[semantic_query] model loaded in {load_seconds:.2f}s", file=sys.stderr, flush=True)
        encoder = QueryEncoder(embedder=embedder, prefix=args.prefix)
        warmup_started = time.perf_counter()
        encoder.warmup()
        print(
            f"[semantic_query] warmup finished in {time.perf_counter() - warmup_started:.2f}s "
            f"(total {time.perf_counter() - started:.2f}s)",
            file=sys.stderr,
            flush=True,
        )
    except KeyboardInterrupt:
        print("[semantic_query] loading interrupted", file=sys.stderr, flush=True)
        return 0
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc(file=sys.stderr)
        output.emit({"type": "fatal", "error": _error_message(exc)})
        return 1

    if stop_event.is_set():
        return 0
    if not output.emit({"type": "ready", "dim": DIM, "model": args.model}):
        return 0

    try:
        _serve(output, encoder, stop_event)
    except KeyboardInterrupt:
        print("[semantic_query] interrupted", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
