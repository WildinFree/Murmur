"""Integration tests for real router + isolated Kokoro worker lifecycle, cache, cancellation, and RSS recovery."""

import os
from pathlib import Path
import subprocess
import sys
import time

ENGINE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.protocol import read_frame, write_frame  # noqa: E402


def test_real_router_synthesis_cache_cancellation_and_idle_rss_recovery():
    env = os.environ.copy()
    env["HF_HUB_OFFLINE"] = "1"
    env["PYTHONPATH"] = str(ENGINE_ROOT)
    env["MURMUR_IDLE_TIMEOUT_SEC"] = "1.2"

    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "murmur_engine.router"],
        cwd=str(ENGINE_ROOT),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        ready = read_frame(proc.stdout)
        assert ready is not None and ready["type"] == "host_ready"
        voice_ids = {v["id"] for v in ready["voices"]}
        assert {"af_heart", "af_bella", "bf_emma", "hf_meera"}.issubset(voice_ids)
        assert len(ready["voices"]) >= 9
        assert ready["routerRssMb"] is not None and ready["routerRssMb"] < 35.0

        # Router stays unloaded before first synth request
        write_frame(proc.stdin, {"type": "status"})
        st0 = read_frame(proc.stdout)
        assert st0 is not None and st0["workerAlive"] is False and st0["modelLoaded"] is False

        # 1. English synthesis -> wordTimings populated, worker lazily spawned
        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "int-1",
                "genId": 1,
                "voiceId": "af_heart",
                "speed": 1.0,
                "text": "Good audio feels natural. Second sentence plays next.",
                "enforceLookahead": False,
            },
        )
        chunks_g1 = []
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "audio_chunk" and msg["genId"] == 1:
                chunks_g1.append(msg)
            elif msg["type"] == "stream_done" and msg["genId"] == 1:
                break
            elif msg["type"] == "error":
                raise AssertionError(msg)

        assert len(chunks_g1) == 2
        assert len(chunks_g1[0]["wordTimings"]) >= 3
        assert chunks_g1[0]["cached"] is False

        # 2. Backward repeat -> LRU cache hit < 50ms
        t_cache = time.perf_counter()
        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "int-1",
                "genId": 2,
                "voiceId": "af_heart",
                "speed": 1.0,
                "sentences": ["Good audio feels natural."],
                "startIndex": 0,
                "enforceLookahead": False,
            },
        )
        cached_chunk = None
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "audio_chunk" and msg["genId"] == 2:
                cached_chunk = msg
            elif msg["type"] == "stream_done" and msg["genId"] == 2:
                break
        cache_ms = (time.perf_counter() - t_cache) * 1000
        assert cached_chunk is not None and cached_chunk["cached"] is True and cached_chunk["synthMs"] == 0.0
        assert cache_ms < 50.0, f"Expected cached replay < 50ms, took {cache_ms:.1f}ms"

        # 3. Hindi Devanagari + English mixed -> splits on '।' and keeps wordTimings empty
        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "int-2",
                "genId": 3,
                "voiceId": "hf_meera",
                "speed": 1.0,
                "text": "यह पहला वाक्य है। आज हम Chrome Extension देखेंगे।",
                "enforceLookahead": False,
            },
        )
        chunks_hi = []
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "audio_chunk" and msg["genId"] == 3:
                chunks_hi.append(msg)
            elif msg["type"] == "stream_done" and msg["genId"] == 3:
                break
        assert len(chunks_hi) == 2
        assert all(c["wordTimings"] == [] for c in chunks_hi)

        # 4. Wait past idle timeout (1.2s) -> worker exits and 100% worker RAM is reclaimed
        unloaded_msg = None
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            msg = read_frame(proc.stdout)
            if msg and msg["type"] == "unloaded":
                unloaded_msg = msg
                break
        assert unloaded_msg is not None and unloaded_msg["reason"] == "idle_timeout"
        assert unloaded_msg["routerRssMb"] is not None and unloaded_msg["routerRssMb"] < 35.0

        write_frame(proc.stdin, {"type": "status"})
        st_idle = read_frame(proc.stdout)
        assert st_idle is not None and st_idle["workerAlive"] is False and st_idle["routerRssMb"] < 35.0

        # 5. Preview after idle unload transparently respawns child worker
        write_frame(
            proc.stdin,
            {"type": "preview", "sessionId": "prev-1", "genId": 4, "voiceId": "bf_emma", "speed": 1.0},
        )
        prev_chunks = []
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "audio_chunk" and msg["genId"] == 4:
                prev_chunks.append(msg)
            elif msg["type"] == "stream_done" and msg["genId"] == 4:
                break
        assert len(prev_chunks) == 1 and prev_chunks[0]["isPreview"] is True

        # 6. Rapid router-level cancellation test: start multi-sentence gen 5, cancel mid-stream, verify 0 leaks after ack
        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "int-3",
                "genId": 5,
                "voiceId": "af_heart",
                "speed": 1.0,
                "text": "One short sentence. Two longer sentence to keep worker busy. Three never reached. Four never reached.",
                "enforceLookahead": False,
            },
        )
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "audio_chunk" and msg["genId"] == 5:
                break

        write_frame(proc.stdin, {"type": "cancel", "genId": 6})
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg["type"] == "cancelled":
                break

        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "int-4",
                "genId": 7,
                "voiceId": "af_heart",
                "speed": 1.0,
                "text": "Clean replacement.",
                "enforceLookahead": False,
            },
        )
        leaked_gen5 = 0
        got_gen7 = False
        while True:
            msg = read_frame(proc.stdout)
            assert msg is not None
            if msg.get("genId") == 5 and msg["type"] == "audio_chunk":
                leaked_gen5 += 1
            elif msg.get("genId") == 7 and msg["type"] == "audio_chunk":
                got_gen7 = True
            elif msg.get("genId") == 7 and msg["type"] == "stream_done":
                break
        assert leaked_gen5 == 0 and got_gen7

        write_frame(proc.stdin, {"type": "quit"})
        proc.wait(timeout=5)
        assert proc.returncode == 0
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=3)


def test_nonblocking_cold_boot_cancel_and_supersede():
    env = os.environ.copy()
    env["HF_HUB_OFFLINE"] = "1"
    env["PYTHONPATH"] = str(ENGINE_ROOT)
    env["MURMUR_IDLE_TIMEOUT_SEC"] = "60.0"

    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "murmur_engine.router"],
        cwd=str(ENGINE_ROOT),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        ready = read_frame(proc.stdout)
        assert ready is not None and ready["type"] == "host_ready"

        t0 = time.perf_counter()
        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "boot-1",
                "genId": 1,
                "voiceId": "af_heart",
                "speed": 1.0,
                "text": "Superseded cold sentence.",
                "enforceLookahead": False,
            },
        )
        msg1 = read_frame(proc.stdout)
        status_ms = (time.perf_counter() - t0) * 1000
        assert msg1 is not None and msg1["type"] == "status" and msg1.get("phase") == "starting_engine"
        assert status_ms < 500.0, f"Router blocked during worker spawn ({status_ms:.1f}ms)"

        # Immediately cancel gen 1 and supersede with gen 2 BEFORE PyTorch finishes importing
        write_frame(proc.stdin, {"type": "cancel", "genId": 2})
        cancel_msg = read_frame(proc.stdout)
        cancel_ms = (time.perf_counter() - t0) * 1000
        assert cancel_msg is not None and cancel_msg["type"] == "cancelled" and cancel_msg["genId"] == 2
        assert cancel_ms < 750.0, f"Cancel blocked behind worker import ({cancel_ms:.1f}ms)"

        write_frame(
            proc.stdin,
            {
                "type": "synthesize",
                "sessionId": "boot-2",
                "genId": 3,
                "voiceId": "af_heart",
                "speed": 1.0,
                "text": "Replacement sentence works cleanly.",
                "enforceLookahead": False,
            },
        )
        leaked_gen1 = 0
        got_gen3 = False
        while True:
            m = read_frame(proc.stdout)
            assert m is not None
            if m.get("genId") == 1 and m["type"] == "audio_chunk":
                leaked_gen1 += 1
            elif m.get("genId") == 3 and m["type"] == "audio_chunk":
                got_gen3 = True
            elif m.get("genId") == 3 and m["type"] == "stream_done":
                break
            elif m["type"] == "error":
                raise AssertionError(m)
        assert leaked_gen1 == 0 and got_gen3

        write_frame(proc.stdin, {"type": "quit"})
        proc.wait(timeout=5)
        assert proc.returncode == 0
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=3)
