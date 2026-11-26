"""Unit tests for bounded ephemeral AudioLRUCache."""

from pathlib import Path
import sys

ENGINE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.cache import AudioLRUCache, CachedAudio  # noqa: E402


def _make_audio(n_bytes: int) -> CachedAudio:
    return CachedAudio(
        pcm16_bytes=b"\x01\x00" * (n_bytes // 2),
        sample_rate=24000,
        duration_sec=n_bytes / 48000.0,
        word_timings=(),
    )


def test_cache_key_differentiation_and_lru_eviction():
    cache = AudioLRUCache(max_entries=3, max_bytes=300)
    k1 = cache.make_key("Hello", "af_heart", "a", 1.0)
    k2 = cache.make_key("Hello", "af_bella", "a", 1.0)
    k3 = cache.make_key("Hello", "af_heart", "a", 1.25)
    k4 = cache.make_key("World", "af_heart", "a", 1.0)

    cache.put(k1, _make_audio(100))
    cache.put(k2, _make_audio(100))
    cache.put(k3, _make_audio(100))
    assert cache.stats()["entries"] == 3
    assert cache.stats()["bytes"] == 300

    # Access k1 so k2 becomes least-recently-used
    assert cache.get(k1) is not None
    cache.put(k4, _make_audio(120))  # 300 + 120 > 300 -> must evict k2 and k3!
    assert cache.get(k1) is not None
    assert cache.get(k2) is None
    assert cache.get(k3) is None
    assert cache.get(k4) is not None
    assert cache.stats()["bytes"] <= 300
    assert cache.stats()["entries"] <= 3
