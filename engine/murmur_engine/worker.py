"""Isolated child inference worker process (owns PyTorch/Kokoro model and LRU cache)."""

from __future__ import annotations

import os
from pathlib import Path
import sys
import threading

import psutil

os.environ["HF_HUB_OFFLINE"] = "1"

from .baseline import KokoroPyTorchEngine  # noqa: E402
from .protocol import read_frame, write_frame  # noqa: E402
from .synthesizer import SynthesisCoordinator  # noqa: E402
from .voices import VoiceRegistry  # noqa: E402


def run_worker(model_dir: Path, cpu_threads: int = 6) -> int:
    write_lock = threading.Lock()
    proc = psutil.Process(os.getpid())

    def emit(obj: dict) -> None:
        write_frame(sys.stdout.buffer, obj, lock=write_lock, enforce_host_cap=True)

    registry = VoiceRegistry(model_dir)
    backend = KokoroPyTorchEngine(model_dir=model_dir, cpu_threads=cpu_threads)
    coordinator = SynthesisCoordinator(backend=backend, registry=registry, emit_fn=emit)

    emit({"type": "worker_ready", "pid": os.getpid()})

    try:
        while True:
            msg = read_frame(sys.stdin.buffer)
            if msg is None:
                break
            mtype = msg.get("type")
            if mtype == "synthesize" or mtype == "preview":
                sentences = coordinator.start_request(
                    session_id=msg["sessionId"],
                    gen_id=int(msg["genId"]),
                    voice_id=msg.get("voiceId"),
                    speed=float(msg.get("speed", 1.0)),
                    sentences_raw=msg.get("sentences"),
                    raw_text=msg.get("text"),
                    start_sentence_index=int(msg.get("startIndex", 0)),
                    start_chunk_index=int(msg.get("startChunkIndex", 0)),
                    is_preview=(mtype == "preview"),
                    enforce_lookahead=bool(msg.get("enforceLookahead", True)),
                )
                emit(
                    {
                        "type": "segmented",
                        "sessionId": msg["sessionId"],
                        "genId": int(msg["genId"]),
                        "sentences": sentences,
                        "isPreview": mtype == "preview",
                    }
                )
            elif mtype == "cancel":
                new_gid = coordinator.cancel(msg.get("genId"))
                emit({"type": "cancelled", "genId": new_gid})
            elif mtype == "pause":
                coordinator.pause(msg.get("genId"))
                emit({"type": "paused_ack", "genId": msg.get("genId")})
            elif mtype == "resume":
                coordinator.resume(msg.get("genId"))
                emit({"type": "resumed_ack", "genId": msg.get("genId")})
            elif mtype == "chunk_ack":
                coordinator.ack_consumed(int(msg["genId"]), int(msg["seq"]))
            elif mtype == "status":
                info = proc.memory_info()
                emit(
                    {
                        "type": "worker_status",
                        "pid": os.getpid(),
                        "modelLoaded": backend.is_loaded,
                        "busy": coordinator.is_busy,
                        "rssMb": round(info.rss / 1048576.0, 1),
                        "privateMb": round(getattr(info, "private", info.rss) / 1048576.0, 1),
                        "cache": coordinator.cache.stats(),
                    }
                )
            elif mtype == "shutdown":
                break
    finally:
        coordinator.shutdown()
    return 0


if __name__ == "__main__":
    engine_root = Path(__file__).resolve().parents[1]
    default_model_dir = engine_root.parent / "model"
    auto_threads = str(max(4, min(10, (os.cpu_count() or 8) - 2)))
    threads = int(os.environ.get("MURMUR_CPU_THREADS", auto_threads))
    raise SystemExit(run_worker(default_model_dir, cpu_threads=threads))
