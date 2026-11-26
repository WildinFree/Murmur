"""Kokoro synthesis coordinator with bounded lookahead, LRU caching, and 4-level cancellation."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import threading
import time
from typing import Callable, Protocol

import numpy as np

from .cache import AudioLRUCache, CachedAudio
from .protocol import iter_b64_slices
from .segmenter import InferenceChunk, LogicalSentence, segment_text
from .voices import VoiceInfo, VoiceRegistry

SAMPLE_RATE = 24_000


class SynthesisBackend(Protocol):
    """Minimal backend protocol allowing real Kokoro PyTorch or deterministic test doubles."""

    def load(self) -> float: ...
    @property
    def is_loaded(self) -> bool: ...
    def synthesize(self, text: str, voice_id: str, speed: float = 1.0) -> list: ...
    def unload(self) -> None: ...


@dataclass(frozen=True, slots=True)
class SynthesisRequest:
    session_id: str
    gen_id: int
    voice: VoiceInfo
    speed: float
    sentences: tuple[LogicalSentence, ...]
    start_sentence_index: int = 0
    start_chunk_index: int = 0
    is_preview: bool = False
    enforce_lookahead: bool = True


def float32_to_pcm16_bytes(audio: np.ndarray) -> bytes:
    clipped = np.clip(audio, -1.0, 1.0)
    return (clipped * 32767.0).astype("<i2").tobytes()


def _norm_for_match(text: str) -> str:
    return (
        text.lower()
        .replace("\u2019", "'")
        .replace("\u2018", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
    )


def extract_word_timings(
    tokens: list | None,
    chunk_text: str,
    chunk_rel_start: int,
    time_offset_sec: float = 0.0,
    initial_search_pos: int = 0,
) -> tuple[dict, ...]:
    """Map English MToken pred_dur timestamps back to character spans in the parent sentence."""
    if not tokens:
        return ()

    timings: list[dict] = []
    search_pos = max(0, min(len(chunk_text), initial_search_pos))
    norm_chunk = _norm_for_match(chunk_text)
    for tk in tokens:
        start_ts = getattr(tk, "start_ts", None)
        end_ts = getattr(tk, "end_ts", None)
        word = getattr(tk, "text", "")
        if not word or not word.strip() or start_ts is None or end_ts is None:
            continue
        idx = chunk_text.find(word, search_pos)
        if idx == -1:
            norm_word = _norm_for_match(word)
            idx = norm_chunk.find(norm_word, search_pos)
            # Guard against a single short punctuation/char token leaping across the remainder of the sentence.
            if idx != -1 and len(norm_word) <= 2 and idx - search_pos > 18:
                idx = -1
        if idx == -1:
            continue
        char_start = chunk_rel_start + idx
        char_end = char_start + len(word)
        search_pos = idx + len(word)
        if char_end <= char_start:
            continue
        timings.append(
            {
                "text": word,
                "charStart": char_start,
                "charEnd": char_end,
                "startSec": round(float(start_ts) + time_offset_sec, 4),
                "endSec": round(float(end_ts) + time_offset_sec, 4),
            }
        )
    return tuple(timings)


class SynthesisCoordinator:
    """Coordinates lazy synthesis, adaptive bounded lookahead, LRU caching, and cancellation."""

    def __init__(
        self,
        backend: SynthesisBackend,
        registry: VoiceRegistry,
        emit_fn: Callable[[dict], None],
        cache: AudioLRUCache | None = None,
        max_lookahead_chunks: int = 3,
        max_lookahead_bytes: int = 4 * 1024 * 1024,
    ) -> None:
        self.backend = backend
        self.registry = registry
        self.emit = emit_fn
        self.cache = cache or AudioLRUCache()
        self.max_lookahead_chunks = max_lookahead_chunks
        self.max_lookahead_bytes = max_lookahead_bytes

        self._cond = threading.Condition()
        self._active_gen_id = 0
        self._paused = False
        self._pending_request: SynthesisRequest | None = None
        self._consumed_seq = -1
        self._in_flight_bytes: dict[int, int] = {}
        self._shutting_down = False
        self._busy = False

        self._worker_thread = threading.Thread(target=self._run_loop, name="murmur-synth", daemon=True)
        self._worker_thread.start()

    @property
    def active_gen_id(self) -> int:
        with self._cond:
            return self._active_gen_id

    @property
    def is_busy(self) -> bool:
        with self._cond:
            return self._busy or self._pending_request is not None

    def is_current(self, gen_id: int) -> bool:
        with self._cond:
            return gen_id == self._active_gen_id and not self._shutting_down

    def start_request(
        self,
        *,
        session_id: str,
        gen_id: int,
        voice_id: str | None,
        speed: float,
        sentences_raw: list[str] | None = None,
        raw_text: str | None = None,
        start_sentence_index: int = 0,
        start_chunk_index: int = 0,
        is_preview: bool = False,
        enforce_lookahead: bool = True,
    ) -> list[dict]:
        """Cancel any older queued work (Level 1) and schedule a new synthesis stream."""
        voice = self.registry.resolve(voice_id)
        if is_preview and not sentences_raw and not raw_text:
            raw_text = self.registry.preview_text_for(voice)

        if sentences_raw is not None:
            from .segmenter import chunk_logical_sentence, detect_script

            logical: list[LogicalSentence] = []
            offset = 0
            for idx, stext in enumerate(sentences_raw):
                norm = " ".join(stext.split())
                chunks = chunk_logical_sentence(idx, norm)
                if chunks:
                    logical.append(
                        LogicalSentence(
                            index=len(logical),
                            text=norm,
                            orig_start=offset,
                            orig_end=offset + len(stext),
                            script=detect_script(norm),
                            chunks=chunks,
                        )
                    )
                offset += len(stext) + 1
        else:
            logical = segment_text(raw_text or "")

        req = SynthesisRequest(
            session_id=session_id,
            gen_id=gen_id,
            voice=voice,
            speed=max(0.5, min(2.0, float(speed))),
            sentences=tuple(logical),
            start_sentence_index=max(0, min(start_sentence_index, max(0, len(logical) - 1))),
            start_chunk_index=max(0, int(start_chunk_index)),
            is_preview=is_preview,
            enforce_lookahead=enforce_lookahead,
        )

        with self._cond:
            self._active_gen_id = gen_id
            self._paused = False
            self._consumed_seq = -1
            self._in_flight_bytes.clear()
            self._pending_request = req
            self._cond.notify_all()

        return [
            {
                "index": s.index,
                "text": s.text,
                "origStart": s.orig_start,
                "origEnd": s.orig_end,
                "script": s.script,
                "chunkCount": len(s.chunks),
            }
            for s in logical
        ]

    def cancel(self, new_gen_id: int | None = None) -> int:
        """Invalidate queued and in-flight work immediately (Levels 1, 2, 3)."""
        with self._cond:
            self._active_gen_id = new_gen_id if new_gen_id is not None else self._active_gen_id + 1
            self._paused = False
            self._pending_request = None
            self._in_flight_bytes.clear()
            gid = self._active_gen_id
            self._cond.notify_all()
            return gid

    def pause(self, gen_id: int | None = None) -> None:
        """Pause scheduling any further lookahead chunks without dropping active session."""
        with self._cond:
            if gen_id is None or gen_id == self._active_gen_id:
                self._paused = True
                self._cond.notify_all()

    def resume(self, gen_id: int | None = None) -> None:
        with self._cond:
            if gen_id is None or gen_id == self._active_gen_id:
                self._paused = False
                self._cond.notify_all()

    def ack_consumed(self, gen_id: int, seq: int) -> None:
        """Advance playback frontier so bounded lookahead can synthesize upcoming chunks."""
        with self._cond:
            if gen_id != self._active_gen_id:
                return
            if seq > self._consumed_seq:
                self._consumed_seq = seq
            for k in list(self._in_flight_bytes):
                if k <= seq:
                    self._in_flight_bytes.pop(k, None)
            self._cond.notify_all()

    def shutdown(self) -> None:
        with self._cond:
            self._shutting_down = True
            self._active_gen_id += 1
            self._pending_request = None
            self._cond.notify_all()
        self._worker_thread.join(timeout=5.0)
        self.cache.clear()
        self.backend.unload()

    def _run_loop(self) -> None:
        while True:
            with self._cond:
                while not self._shutting_down and self._pending_request is None:
                    self._busy = False
                    self._cond.wait()
                if self._shutting_down:
                    self._busy = False
                    return
                req = self._pending_request
                self._pending_request = None
                self._busy = True

            if req is not None:
                self._process_request(req)

    def _wait_for_lookahead_slot(self, gen_id: int, seq: int, enforce_lookahead: bool) -> bool:
        """Wait while paused or lookahead window is full; returns False if cancelled."""
        with self._cond:
            while True:
                if self._shutting_down or gen_id != self._active_gen_id:
                    return False
                if not self._paused:
                    if not enforce_lookahead:
                        return True
                    # Always allow chunk seq=0 (TTFA priority) and up to max_lookahead_chunks ahead of consumed.
                    baseline = max(0, self._consumed_seq)
                    ahead_count = seq - baseline
                    buffered_bytes = sum(self._in_flight_bytes.values())
                    if seq == 0 or (
                        ahead_count <= self.max_lookahead_chunks
                        and buffered_bytes < self.max_lookahead_bytes
                    ):
                        return True
                self._cond.wait(timeout=0.5)

    def _synthesize_or_cache(self, chunk: InferenceChunk, voice: VoiceInfo, speed: float) -> tuple[CachedAudio, bool, float]:
        key = self.cache.make_key(chunk.text, voice.id, voice.lang_code, speed)
        cached = self.cache.get(key)
        if cached is not None:
            return cached, True, 0.0

        t0 = time.perf_counter()
        sub_outputs = self.backend.synthesize(chunk.text, voice_id=voice.id, speed=speed)
        synth_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        pcm_parts: list[bytes] = []
        timings: list[dict] = []
        time_cursor = 0.0
        text_cursor = 0
        for sub in sub_outputs:
            pcm_parts.append(float32_to_pcm16_bytes(sub.audio))
            if voice.lang_code in ("a", "b"):
                sub_timings = extract_word_timings(
                    sub.tokens,
                    chunk.text,
                    chunk.rel_start,
                    time_offset_sec=time_cursor,
                    initial_search_pos=text_cursor,
                )
                if sub_timings:
                    timings.extend(sub_timings)
                    text_cursor = max(text_cursor, sub_timings[-1]["charEnd"] - chunk.rel_start)
            time_cursor += sub.duration_sec

        pcm_bytes = b"".join(pcm_parts)
        item = CachedAudio(
            pcm16_bytes=pcm_bytes,
            sample_rate=SAMPLE_RATE,
            duration_sec=len(pcm_bytes) / (2.0 * SAMPLE_RATE),
            word_timings=tuple(timings),
        )
        self.cache.put(key, item)
        return item, False, synth_ms

    def _process_request(self, req: SynthesisRequest) -> None:
        try:
            if not req.sentences:
                if self.is_current(req.gen_id):
                    self.emit({"type": "stream_done", "sessionId": req.session_id, "genId": req.gen_id})
                return

            if not self.backend.is_loaded:
                if not self.is_current(req.gen_id):
                    return
                self.emit({"type": "status", "status": "loading", "phase": "loading_model", "genId": req.gen_id})
                load_s = self.backend.load()
                if not self.is_current(req.gen_id):
                    return
                self.emit({"type": "model_loaded", "loadSec": round(load_s, 3), "genId": req.gen_id})

            seq = 0
            sentences_to_run = req.sentences[req.start_sentence_index :]
            for rel_s_idx, sentence in enumerate(sentences_to_run):
                for chunk in sentence.chunks:
                    if not req.is_preview and rel_s_idx == 0 and chunk.chunk_index < req.start_chunk_index:
                        continue
                    if not self._wait_for_lookahead_slot(req.gen_id, seq, req.enforce_lookahead):
                        return

                    item, cache_hit, synth_ms = self._synthesize_or_cache(chunk, req.voice, req.speed)
                    # Level 2 cancellation: discard stale result immediately before buffering/emitting.
                    if not self.is_current(req.gen_id):
                        return

                    with self._cond:
                        if req.gen_id == self._active_gen_id:
                            self._in_flight_bytes[seq] = item.byte_size

                    if not item.pcm16_bytes:
                        seq += 1
                        continue

                    slices = list(iter_b64_slices(item.pcm16_bytes))
                    for part_idx, total_parts, b64 in slices:
                        if not self.is_current(req.gen_id):
                            return
                        self.emit(
                            {
                                "type": "audio_chunk",
                                "sessionId": req.session_id,
                                "genId": req.gen_id,
                                "seq": seq,
                                "sentenceIndex": chunk.sentence_index,
                                "chunkIndex": chunk.chunk_index,
                                "totalChunks": chunk.total_chunks,
                                "partIndex": part_idx,
                                "totalParts": total_parts,
                                "sampleRate": item.sample_rate,
                                "durationSec": round(item.duration_sec, 4),
                                "synthMs": synth_ms,
                                "cached": cache_hit,
                                "isPreview": req.is_preview,
                                "wordTimings": item.word_timings if part_idx == 0 else (),
                                "pcm16B64": b64,
                            }
                        )
                    seq += 1

            if self.is_current(req.gen_id):
                self.emit({"type": "stream_done", "sessionId": req.session_id, "genId": req.gen_id})
        except Exception as exc:
            if self.is_current(req.gen_id):
                self.emit({"type": "error", "sessionId": req.session_id, "genId": req.gen_id, "error": str(exc)})
