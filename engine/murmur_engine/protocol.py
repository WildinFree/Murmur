"""Shared binary length-prefixed framing for Chrome Native Messaging and worker IPC."""

from __future__ import annotations

import base64
import json
import struct
import threading
from typing import BinaryIO

MAX_NATIVE_MESSAGE_BYTES = 1024 * 1024
# Keep each raw PCM16 slice <= 450 KB so base64 + JSON envelope stays well under Chrome's 1 MB cap.
MAX_PCM_CHUNK_BYTES = 450 * 1024


def read_frame(stream: BinaryIO) -> dict | None:
    """Read a single 32-bit little-endian length-prefixed JSON message, or None on EOF."""
    raw_len = stream.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len == 0 or msg_len > 64 * 1024 * 1024:
        raise ValueError(f"Invalid frame length: {msg_len}")
    payload = bytearray()
    while len(payload) < msg_len:
        chunk = stream.read(msg_len - len(payload))
        if not chunk:
            return None
        payload.extend(chunk)
    return json.loads(payload.decode("utf-8"))


def write_frame(stream: BinaryIO, obj: dict, lock: threading.Lock | None = None, enforce_host_cap: bool = True) -> None:
    """Serialize obj as UTF-8 JSON with a 4-byte LE length prefix and flush immediately."""
    encoded = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if enforce_host_cap and len(encoded) > MAX_NATIVE_MESSAGE_BYTES:
        raise ValueError(f"Host->Chrome message exceeds 1 MB cap: {len(encoded)} bytes")
    frame = struct.pack("<I", len(encoded)) + encoded
    if lock is not None:
        with lock:
            stream.write(frame)
            stream.flush()
    else:
        stream.write(frame)
        stream.flush()


def iter_b64_slices(pcm_bytes: bytes, max_raw_bytes: int = MAX_PCM_CHUNK_BYTES):
    """Yield (part_index, total_parts, b64_str) chunks safe for Native Messaging limits."""
    if not pcm_bytes:
        return
    total_parts = (len(pcm_bytes) + max_raw_bytes - 1) // max_raw_bytes
    for idx in range(total_parts):
        part = pcm_bytes[idx * max_raw_bytes : (idx + 1) * max_raw_bytes]
        yield idx, total_parts, base64.b64encode(part).decode("ascii")
