"""Offline PyTorch CPU baseline wrapper around local Kokoro-82M assets."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import gc
import time
import warnings

import numpy as np
import torch

from kokoro import KModel, KPipeline

from .voices import VoiceInfo, discover_voices

SAMPLE_RATE = 24_000
REPO_ID = "hexgrad/Kokoro-82M"


@dataclass(slots=True)
class SynthesisChunk:
    """Single synthesized Kokoro forward pass with waveform and raw token durations."""

    graphemes: str
    phonemes: str
    audio: np.ndarray
    pred_dur: np.ndarray | None
    tokens: list | None
    sample_rate: int = SAMPLE_RATE

    @property
    def duration_sec(self) -> float:
        return len(self.audio) / self.sample_rate


class KokoroPyTorchEngine:
    """Manages one lazy-loaded CPU KModel shared across English and Hindi KPipelines."""

    def __init__(self, model_dir: Path | str, cpu_threads: int | None = None) -> None:
        self.model_dir = Path(model_dir).resolve()
        self.config_path = self.model_dir / "config.json"
        self.weights_path = self.model_dir / "kokoro-v1_0.pth"
        self.cpu_threads = cpu_threads
        self.voices: dict[str, VoiceInfo] = {v.id: v for v in discover_voices(self.model_dir)}
        self.model: KModel | None = None
        self.pipelines: dict[str, KPipeline] = {}
        self.voice_tensors: dict[str, torch.FloatTensor] = {}

    @property
    def is_loaded(self) -> bool:
        return self.model is not None

    def load(self) -> float:
        """Load KModel on CPU strictly from local config.json and kokoro-v1_0.pth."""
        if self.model is not None:
            return 0.0
        t0 = time.perf_counter()
        if self.cpu_threads is not None:
            torch.set_num_threads(self.cpu_threads)

        # Suppress noisy PyTorch RNN/weight_norm deprecation warnings while loading v1.0 checkpoint.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            self.model = KModel(
                repo_id=REPO_ID,
                config=str(self.config_path),
                model=str(self.weights_path),
            ).to("cpu").eval()
        return time.perf_counter() - t0

    def _get_pipeline(self, lang_code: str) -> KPipeline:
        if self.model is None:
            self.load()
        if lang_code not in self.pipelines:
            # Share already-loaded spaCy en_core_web_sm across 'a' (US) and 'b' (UK) to avoid duplicate load latency.
            existing_en_nlp = next(
                (p.g2p.nlp for k, p in self.pipelines.items() if k in ("a", "b") and hasattr(p.g2p, "nlp")),
                None,
            )
            if lang_code in ("a", "b") and existing_en_nlp is not None:
                import spacy

                orig_load = spacy.load
                spacy.load = lambda *args, **kwargs: existing_en_nlp
                try:
                    self.pipelines[lang_code] = KPipeline(
                        lang_code=lang_code,
                        repo_id=REPO_ID,
                        model=self.model,
                        device="cpu",
                    )
                finally:
                    spacy.load = orig_load
            else:
                self.pipelines[lang_code] = KPipeline(
                    lang_code=lang_code,
                    repo_id=REPO_ID,
                    model=self.model,
                    device="cpu",
                )
        return self.pipelines[lang_code]

    def _get_voice_tensor(self, voice_id: str) -> torch.FloatTensor:
        if voice_id not in self.voices:
            raise KeyError(f"Unknown or unsupported voice: {voice_id}")
        if voice_id not in self.voice_tensors:
            self.voice_tensors[voice_id] = torch.load(
                self.voices[voice_id].path,
                map_location="cpu",
                weights_only=True,
            )
        return self.voice_tensors[voice_id]

    def synthesize(
        self,
        text: str,
        voice_id: str,
        speed: float = 1.0,
    ) -> list[SynthesisChunk]:
        """Synthesize text using the selected local voice and return all generated chunks."""
        if voice_id not in self.voices:
            self.voices = {v.id: v for v in discover_voices(self.model_dir)}
        voice = self.voices[voice_id]
        pipeline = self._get_pipeline(voice.pipeline_lang_code)
        pack = self._get_voice_tensor(voice_id)

        chunks: list[SynthesisChunk] = []
        with torch.inference_mode():
            for result in pipeline(text, voice=pack, speed=speed):
                if result.audio is None:
                    continue
                audio_np = result.audio.detach().cpu().numpy().astype(np.float32, copy=False)
                pred_dur_np = (
                    result.pred_dur.detach().cpu().numpy()
                    if result.pred_dur is not None
                    else None
                )
                chunks.append(
                    SynthesisChunk(
                        graphemes=result.graphemes,
                        phonemes=result.phonemes,
                        audio=audio_np,
                        pred_dur=pred_dur_np,
                        tokens=result.tokens,
                    )
                )
        return chunks

    def unload(self) -> None:
        """Drop model, G2P pipelines, and voice tensors from Python references."""
        self.pipelines.clear()
        self.voice_tensors.clear()
        self.model = None
        gc.collect()
