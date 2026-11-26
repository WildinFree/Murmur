"""Bounded in-memory LRU cache for synthesized audio chunks and word timings."""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
import threading

CacheKey = tuple[str, str, str, float]


@dataclass(frozen=True, slots=True)
class CachedAudio:
    """Immutable cached synthesis output for instant backward sentence navigation."""

    pcm16_bytes: bytes
    sample_rate: int
    duration_sec: float
    word_timings: tuple[dict, ...]

    @property
    def byte_size(self) -> int:
        return len(self.pcm16_bytes)


class AudioLRUCache:
    """Thread-safe ephemeral LRU cache bounded by both entry count and PCM byte budget."""

    def __init__(self, max_entries: int = 64, max_bytes: int = 32 * 1024 * 1024) -> None:
        if max_entries <= 0 or max_bytes <= 0:
            raise ValueError("max_entries and max_bytes must be positive")
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self._store: OrderedDict[CacheKey, CachedAudio] = OrderedDict()
        self._total_bytes = 0
        self._hits = 0
        self._misses = 0
        self._lock = threading.Lock()

    @staticmethod
    def make_key(text: str, voice_id: str, lang_code: str, speed: float) -> CacheKey:
        return (text, voice_id, lang_code, round(float(speed), 2))

    def get(self, key: CacheKey) -> CachedAudio | None:
        with self._lock:
            item = self._store.get(key)
            if item is None:
                self._misses += 1
                return None
            self._store.move_to_end(key)
            self._hits += 1
            return item

    def put(self, key: CacheKey, value: CachedAudio) -> None:
        if value.byte_size > self.max_bytes:
            return
        with self._lock:
            existing = self._store.pop(key, None)
            if existing is not None:
                self._total_bytes -= existing.byte_size

            while self._store and (
                len(self._store) >= self.max_entries
                or self._total_bytes + value.byte_size > self.max_bytes
            ):
                _, evicted = self._store.popitem(last=False)
                self._total_bytes -= evicted.byte_size

            self._store[key] = value
            self._total_bytes += value.byte_size

    def clear(self) -> None:
        with self._lock:
            self._store.clear()
            self._total_bytes = 0

    def stats(self) -> dict[str, int]:
        with self._lock:
            return {
                "entries": len(self._store),
                "bytes": self._total_bytes,
                "hits": self._hits,
                "misses": self._misses,
            }
