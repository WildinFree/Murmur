"""Unit tests for SynthesisCoordinator lookahead, caching, pause/resume, and 4-level cancellation."""

from dataclasses import dataclass
from pathlib import Path
import sys
import threading
import time

import numpy as np

ENGINE_ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ENGINE_ROOT.parent / "model"
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.cache import AudioLRUCache  # noqa: E402
from murmur_engine.synthesizer import SynthesisCoordinator, extract_word_timings  # noqa: E402
from murmur_engine.voices import VoiceRegistry  # noqa: E402


@dataclass
class FakeSubChunk:
    audio: np.ndarray
    tokens: list | None = None

    @property
    def duration_sec(self) -> float:
        return len(self.audio) / 24000.0


class FakeBackend:
    def __init__(self, delay_sec: float = 0.02) -> None:
        self.delay_sec = delay_sec
        self.is_loaded = False
        self.calls: list[tuple[str, str, float]] = []
        self.lock = threading.Lock()

    def load(self) -> float:
        self.is_loaded = True
        return 0.01

    def synthesize(self, text: str, voice_id: str, speed: float = 1.0) -> list:
        time.sleep(self.delay_sec)
        with self.lock:
            self.calls.append((text, voice_id, speed))
        # Return 0.1s deterministic non-zero sine sample
        samples = (np.sin(np.linspace(0, 10, 2400)) * 0.2).astype(np.float32)
        return [FakeSubChunk(audio=samples)]

    def unload(self) -> None:
        self.is_loaded = False


def test_bounded_lookahead_and_pause_resume():
    events: list[dict] = []
    ev_cond = threading.Condition()

    def emit(obj: dict) -> None:
        with ev_cond:
            events.append(obj)
            ev_cond.notify_all()

    backend = FakeBackend(delay_sec=0.01)
    coord = SynthesisCoordinator(
        backend=backend,
        registry=VoiceRegistry(MODEL_DIR),
        emit_fn=emit,
        cache=AudioLRUCache(max_entries=16, max_bytes=1024 * 1024),
        max_lookahead_chunks=2,
    )
    try:
        sentences = [f"Sentence {i}." for i in range(7)]
        coord.start_request(
            session_id="s1",
            gen_id=1,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=sentences,
            enforce_lookahead=True,
        )
        # With consumed=-1 -> baseline=0 and max_lookahead_chunks=2 -> only seq 0,1,2 should emit!
        time.sleep(0.25)
        emitted_seqs = [e["seq"] for e in events if e["type"] == "audio_chunk"]
        assert emitted_seqs == [0, 1, 2], f"Expected bounded window [0,1,2], got {emitted_seqs}"
        assert len(backend.calls) == 3

        # Pause prevents scheduling even if ack arrives while paused
        coord.pause(1)
        coord.ack_consumed(1, 2)
        time.sleep(0.15)
        assert [e["seq"] for e in events if e["type"] == "audio_chunk"] == [0, 1, 2]

        # Resume unblocks seq 3, 4
        coord.resume(1)
        with ev_cond:
            ok = ev_cond.wait_for(
                lambda: any(e["type"] == "audio_chunk" and e["seq"] == 4 for e in events),
                timeout=2.0,
            )
        assert ok
    finally:
        coord.shutdown()


def test_cancellation_discards_stale_results_and_cache_replays():
    events: list[dict] = []
    ev_cond = threading.Condition()

    def emit(obj: dict) -> None:
        with ev_cond:
            events.append(obj)
            ev_cond.notify_all()

    backend = FakeBackend(delay_sec=0.08)
    coord = SynthesisCoordinator(
        backend=backend,
        registry=VoiceRegistry(MODEL_DIR),
        emit_fn=emit,
        max_lookahead_chunks=5,
    )
    try:
        coord.start_request(
            session_id="s1",
            gen_id=1,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=["First sentence.", "Second sentence.", "Third sentence."],
            enforce_lookahead=False,
        )
        # Wait until gen 1 starts synthesizing chunk 0, then supersede with gen 2 then gen 3
        time.sleep(0.03)
        coord.start_request(
            session_id="s1",
            gen_id=2,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=["Skipped gen 2."],
            enforce_lookahead=False,
        )
        coord.start_request(
            session_id="s1",
            gen_id=3,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=["Final active sentence."],
            enforce_lookahead=False,
        )

        with ev_cond:
            done = ev_cond.wait_for(
                lambda: any(e["type"] == "stream_done" and e.get("genId") == 3 for e in events),
                timeout=3.0,
            )
        assert done
        # Gen 2 must have been queue-dropped; no gen 1 or gen 2 audio should follow gen 3
        gen2_audio = [e for e in events if e["type"] == "audio_chunk" and e["genId"] == 2]
        assert gen2_audio == []
        assert all(text != "Skipped gen 2." for text, _, _ in backend.calls)

        # Replay exact same sentence in gen 4 -> instant LRU cache hit!
        calls_before = len(backend.calls)
        coord.start_request(
            session_id="s1",
            gen_id=4,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=["Final active sentence."],
            enforce_lookahead=False,
        )
        with ev_cond:
            done4 = ev_cond.wait_for(
                lambda: any(e["type"] == "stream_done" and e.get("genId") == 4 for e in events),
                timeout=2.0,
            )
        assert done4
        assert len(backend.calls) == calls_before
        gen4_chunks = [e for e in events if e["type"] == "audio_chunk" and e["genId"] == 4]
        assert len(gen4_chunks) == 1 and gen4_chunks[0]["cached"] is True and gen4_chunks[0]["synthMs"] == 0.0
    finally:
        coord.shutdown()


def test_start_chunk_index_resumes_mid_sentence():
    events: list[dict] = []
    ev_cond = threading.Condition()

    def emit(obj: dict) -> None:
        with ev_cond:
            events.append(obj)
            ev_cond.notify_all()

    backend = FakeBackend(delay_sec=0.01)
    coord = SynthesisCoordinator(
        backend=backend,
        registry=VoiceRegistry(MODEL_DIR),
        emit_fn=emit,
        max_lookahead_chunks=5,
    )
    try:
        long_sentence = (
            "Alpha Clause One goes here, Beta Clause Two continues smoothly, "
            "Gamma Clause Three stretches long enough, Delta Clause Four wraps it up."
        )
        sentences = coord.start_request(
            session_id="s-chunk",
            gen_id=10,
            voice_id="af_heart",
            speed=1.0,
            sentences_raw=[long_sentence, "Final trailing sentence."],
            start_sentence_index=0,
            start_chunk_index=1,
            enforce_lookahead=False,
        )
        assert sentences[0]["chunkCount"] >= 2
        with ev_cond:
            ok = ev_cond.wait_for(
                lambda: any(e["type"] == "stream_done" and e.get("genId") == 10 for e in events),
                timeout=3.0,
            )
        assert ok
        chunks = [(e["sentenceIndex"], e["chunkIndex"]) for e in events if e["type"] == "audio_chunk" and e["genId"] == 10]
        assert chunks[0][0] == 0 and chunks[0][1] >= 1, f"Expected resume at chunk >= 1, got {chunks}"
        assert (0, 0) not in chunks
        assert (1, 0) in chunks
    finally:
        coord.shutdown()


@dataclass
class _Tok:
    text: str
    start_ts: float
    end_ts: float


def test_extract_word_timings_handles_quotes_and_no_zero_width_misses():
    text = "Letraset\u2019s sheets and more versions of Aldus PageMaker"
    toks = [
        _Tok("Letraset's", 0.0, 0.4),
        _Tok("unmatched_x", 0.4, 0.5),
        _Tok("sheets", 0.5, 0.8),
        _Tok("of", 0.8, 0.9),
        _Tok("Aldus", 0.9, 1.3),
    ]
    res = extract_word_timings(toks, text, chunk_rel_start=10, time_offset_sec=0.0)
    assert all(w["charEnd"] > w["charStart"] for w in res)
    assert [text[w["charStart"] - 10 : w["charEnd"] - 10] for w in res] == [
        "Letraset\u2019s",
        "sheets",
        "of",
        "Aldus",
    ]
    # Sub-chunk cursor continuation stays monotonic cleanly
    res2 = extract_word_timings(
        [_Tok("PageMaker", 0.0, 0.5)],
        text,
        chunk_rel_start=10,
        time_offset_sec=1.3,
        initial_search_pos=res[-1]["charEnd"] - 10,
    )
    assert len(res2) == 1
    assert text[res2[0]["charStart"] - 10 : res2[0]["charEnd"] - 10] == "PageMaker"
    assert res2[0]["startSec"] == 1.3
