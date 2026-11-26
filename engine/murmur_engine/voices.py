"""Automatic local voice discovery and metadata registry for all Kokoro voices."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path

# Pure-stdlib constant matching kokoro.pipeline.LANG_CODES (never import kokoro/torch in router!)
KOKORO_LANG_CODES: frozenset[str] = frozenset({"a", "b", "e", "f", "h", "i", "p", "j", "z"})

# Prefix code -> (lang_group, language_name, short_tag, accent_label)
LANG_METADATA: dict[str, tuple[str, str, str, str]] = {
    "a": ("en", "English", "US", "American"),
    "b": ("en", "English", "UK", "British"),
    "h": ("hi", "Hindi", "HI", "Indian"),
    "e": ("es", "Spanish", "ES", "Spanish"),
    "f": ("fr", "French", "FR", "French"),
    "i": ("it", "Italian", "IT", "Italian"),
    "p": ("pt", "Portuguese", "PT", "Brazilian"),
    "j": ("ja", "Japanese", "JA", "Japanese"),
    "z": ("zh", "Chinese", "ZH", "Mandarin"),
}

GENDER_MAP: dict[str, str] = {
    "f": "female",
    "m": "male",
}

PREVIEW_TEXTS: dict[str, str] = {
    "a": "Hi, I am {name}, and you can select any text on a webpage whenever you want to listen.",
    "b": "Hello, I am {name}, ready to read webpages and articles aloud with calm British clarity.",
    "h": "नमस्ते, मैं {name} हूँ, और मैं आपके चुने हुए किसी भी हिंदी या अंग्रेज़ी पाठ को स्पष्ट रूप से पढ़ सकती हूँ।",
    "e": "Hola, soy {name}. Selecciona cualquier texto de esta página para escucharlo en voz alta.",
    "f": "Bonjour, je suis {name}. Sélectionnez n'importe quel passage sur la page pour l'écouter à voix haute.",
    "i": "Ciao, sono {name}. Seleziona qualsiasi testo sulla pagina per ascoltarlo ad alta voce.",
    "p": "Olá, eu sou {name}. Selecione qualquer trecho na página para ouvir em voz alta.",
    "j": "こんにちは、{name}です。ページ上のテキストを選択すると、すぐに読み上げます。",
    "z": "你好，我是{name}，选中网页上的任意文字即可开始本地朗读。",
}

HINDI_SPOKEN_NAMES: dict[str, str] = {
    "hf_meera": "मीरा",
    "hf_kavya": "काव्या",
    "hm_kabir": "कबीर",
    "hm_rohan": "रोहन",
    "hf_alpha": "मीरा",
    "hf_beta": "काव्या",
    "hm_omega": "कबीर",
    "hm_psi": "रोहन",
}

LEGACY_VOICE_ALIASES: dict[str, str] = {
    "hf_alpha": "hf_meera",
    "hf_beta": "hf_kavya",
    "hm_omega": "hm_kabir",
    "hm_psi": "hm_rohan",
}

FRIENDLY_DISPLAY_NAMES: dict[str, str] = {
    "hf_alpha": "Meera",
    "hf_beta": "Kavya",
    "hm_omega": "Kabir",
    "hm_psi": "Rohan",
}

CURATED_SAMPLES: dict[str, str] = {
    "af_heart": "Warm balanced cadence for long-form articles",
    "af_alloy": "Clear versatile tone with smooth natural flow",
    "af_aoede": "Melodic expressive voice great for storytelling",
    "af_bella": "Crisp editorial pacing and clear articulation",
    "af_jessica": "Bright conversational clarity for everyday reading",
    "af_kore": "Poised resonant delivery with clean diction",
    "af_nicole": "Soft calm whisper-light narration",
    "af_nova": "Modern upbeat voice for news and blogs",
    "af_river": "Relaxed fluid cadence for effortless listening",
    "af_sarah": "Direct clear voice for documentation",
    "af_sky": "Light airy inflection with gentle warmth",
    "am_adam": "Grounded deep cadence for technical reading",
    "am_echo": "Smooth resonant tone with steady rhythm",
    "am_eric": "Measured articulate narration for essays",
    "am_fenrir": "Bold expressive voice with rich presence",
    "am_liam": "Warm approachable cadence for long reads",
    "am_michael": "Steady conversational newsreader delivery",
    "am_onyx": "Deep authoritative studio-grade timbre",
    "am_puck": "Nimble lively delivery with crisp emphasis",
    "am_santa": "Jovial warm storytelling baritone",
    "bf_alice": "Polished crisp British voice for journalism",
    "bf_emma": "Clean Southern British essay cadence",
    "bf_isabella": "Warm refined British narration tone",
    "bf_lily": "Bright delicate British reading delivery",
    "bm_daniel": "Clear poised British broadcast delivery",
    "bm_fable": "Expressive theatrical British storytelling voice",
    "bm_george": "Measured formal British prose tone",
    "bm_lewis": "Calm thoughtful British academic cadence",
    "hf_meera": "स्पष्ट और संतुलित हिंदी व अंग्रेज़ी पठन",
    "hf_kavya": "सहज और मधुर वाचन लंबे लेखों के लिए",
    "hm_kabir": "गंभीर और स्थिर हिंदी समाचार शैली",
    "hm_rohan": "तेज़ और स्पष्ट संवाद वाचन शैली",
    "hf_alpha": "स्पष्ट और संतुलित हिंदी व अंग्रेज़ी पठन",
    "hf_beta": "सहज और मधुर वाचन लंबे लेखों के लिए",
    "hm_omega": "गंभीर और स्थिर हिंदी समाचार शैली",
    "hm_psi": "तेज़ और स्पष्ट संवाद वाचन शैली",
}

DEFAULT_VOICES: dict[str, str] = {
    "en": "af_heart",
    "hi": "hf_meera",
}

LANG_SORT_ORDER: dict[str, int] = {
    "en": 0,
    "hi": 1,
    "es": 2,
    "fr": 3,
    "it": 4,
    "pt": 5,
    "ja": 6,
    "zh": 7,
}


@dataclass(frozen=True, slots=True)
class VoiceInfo:
    """Verified metadata for a local Kokoro voice style tensor."""

    id: str
    name: str
    lang: str
    lang_code: str
    language: str
    accent: str
    gender: str
    meta: str
    sample: str
    path: Path

    @property
    def pipeline_lang_code(self) -> str:
        return self.lang_code if self.lang_code in KOKORO_LANG_CODES else "a"

    def to_dict(self) -> dict[str, str]:
        data = asdict(self)
        data["path"] = str(self.path)
        return data


def _parse_voice_filename(pt_file: Path) -> VoiceInfo:
    stem = pt_file.stem
    if "_" in stem and len(stem.split("_", 1)[0]) == 2:
        prefix, raw_name = stem.split("_", 1)
        lang_code = prefix[0].lower()
        gender_code = prefix[1].lower()
        gender = GENDER_MAP.get(gender_code, "voice")
        if lang_code in LANG_METADATA:
            lang_group, language, short_tag, accent = LANG_METADATA[lang_code]
        else:
            lang_group = lang_code
            language = f"Language ({lang_code.upper()})"
            short_tag = lang_code.upper()
            accent = short_tag
        display_name = FRIENDLY_DISPLAY_NAMES.get(stem, raw_name.replace("_", " ").title())
        gender_label = gender.title() if gender in ("female", "male") else "Voice"
        meta = f"{short_tag} · {gender_label}"
        fallback_sample = f"{accent} · {gender_label} local neural voice"
    else:
        lang_code = "a"
        lang_group = "custom"
        language = "Custom"
        accent = "Local"
        gender = "voice"
        display_name = stem.replace("_", " ").replace("-", " ").title()
        meta = "Local · Voice"
        fallback_sample = "Local Kokoro voice style tensor"

    return VoiceInfo(
        id=stem,
        name=display_name,
        lang=lang_group,
        lang_code=lang_code,
        language=language,
        accent=accent,
        gender=gender,
        meta=meta,
        sample=CURATED_SAMPLES.get(stem, fallback_sample),
        path=pt_file.resolve(),
    )


def discover_voices(model_dir: Path) -> list[VoiceInfo]:
    """Automatically discover and sort all valid .pt voice files under model_dir/voices."""
    voices_dir = Path(model_dir) / "voices"
    if not voices_dir.is_dir():
        raise FileNotFoundError(f"Voices directory not found: {voices_dir}")

    voices = [_parse_voice_filename(pt_file) for pt_file in sorted(voices_dir.glob("*.pt"))]
    voices.sort(
        key=lambda v: (
            LANG_SORT_ORDER.get(v.lang, 50),
            0 if v.id == DEFAULT_VOICES.get(v.lang) else 1,
            0 if v.lang_code == "a" else 1 if v.lang_code == "b" else 2,
            0 if v.gender == "female" else 1,
            v.name.lower(),
            v.id.lower(),
        )
    )
    return voices


class VoiceRegistry:
    """Auto-discovered local registry exposing every valid .pt voice under model_dir/voices."""

    def __init__(self, model_dir: Path | str) -> None:
        self.model_dir = Path(model_dir).resolve()
        self._voices: dict[str, VoiceInfo] = {}
        self.refresh()

    def refresh(self) -> None:
        self._voices = {v.id: v for v in discover_voices(self.model_dir)}

    def list_voices(self) -> list[VoiceInfo]:
        return list(self._voices.values())

    def to_dict_list(self) -> list[dict[str, str]]:
        return [v.to_dict() for v in self._voices.values()]

    def get(self, voice_id: str) -> VoiceInfo | None:
        return self._voices.get(voice_id)

    def resolve(self, voice_id: str | None, preferred_lang: str = "en") -> VoiceInfo:
        """Return requested voice if valid, or fall back cleanly after re-scanning voices folder."""
        if voice_id and voice_id not in self._voices:
            self.refresh()
        if voice_id and voice_id in self._voices:
            return self._voices[voice_id]
        if voice_id and voice_id in LEGACY_VOICE_ALIASES:
            mapped = LEGACY_VOICE_ALIASES[voice_id]
            if mapped in self._voices:
                return self._voices[mapped]
        fallback_id = DEFAULT_VOICES.get(preferred_lang)
        if fallback_id and fallback_id in self._voices:
            return self._voices[fallback_id]
        for v in self._voices.values():
            if v.lang == preferred_lang:
                return v
        if not self._voices:
            raise FileNotFoundError(f"No .pt voice files found in {self.model_dir / 'voices'}")
        return next(iter(self._voices.values()))

    @staticmethod
    def preview_text_for(voice: VoiceInfo) -> str:
        if voice.lang_code == "h":
            spoken_name = HINDI_SPOKEN_NAMES.get(voice.id, voice.name)
            if voice.gender == "male":
                return f"नमस्ते, मैं {spoken_name} हूँ, और मैं आपके चुने हुए किसी भी हिंदी या अंग्रेज़ी पाठ को स्पष्ट रूप से पढ़ सकता हूँ।"
            return f"नमस्ते, मैं {spoken_name} हूँ, और मैं आपके चुने हुए किसी भी हिंदी या अंग्रेज़ी पाठ को स्पष्ट रूप से पढ़ सकती हूँ।"
        tmpl = PREVIEW_TEXTS.get(voice.lang_code, PREVIEW_TEXTS["a"])
        return tmpl.replace("{name}", voice.name)
