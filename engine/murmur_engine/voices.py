"""Strict local voice discovery and metadata registry for English and Hindi Kokoro voices."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path

LANG_METADATA: dict[str, tuple[str, str]] = {
    "a": ("English", "American"),
    "b": ("English", "British"),
    "h": ("Hindi", "Indian"),
}

GENDER_MAP: dict[str, str] = {
    "f": "female",
    "m": "male",
}

PREVIEW_TEXTS: dict[str, str] = {
    "a": "Hi, I am {name}, and you can select any text on a webpage whenever you want to listen.",
    "b": "Hello, I am {name}, ready to read webpages and articles aloud with calm British clarity.",
    "h": "नमस्ते, मैं {name} हूँ, और मैं आपके चुने हुए किसी भी हिंदी या अंग्रेज़ी पाठ को स्पष्ट रूप से पढ़ सकती हूँ।",
}

HINDI_SPOKEN_NAMES: dict[str, str] = {
    "hf_alpha": "अल्फ़ा",
}

DEFAULT_VOICES: dict[str, str] = {
    "en": "af_heart",
    "hi": "hf_alpha",
}


@dataclass(frozen=True, slots=True)
class VoiceInfo:
    """Verified metadata for a local Kokoro voice style tensor."""

    id: str
    name: str
    lang_code: str
    language: str
    accent: str
    gender: str
    path: Path

    def to_dict(self) -> dict[str, str]:
        data = asdict(self)
        data["path"] = str(self.path)
        return data


def discover_voices(model_dir: Path) -> list[VoiceInfo]:
    """Return sorted verified English and Hindi voices present under model_dir/voices."""
    voices_dir = Path(model_dir) / "voices"
    if not voices_dir.is_dir():
        raise FileNotFoundError(f"Voices directory not found: {voices_dir}")

    voices: list[VoiceInfo] = []
    for pt_file in sorted(voices_dir.glob("*.pt")):
        stem = pt_file.stem
        if "_" not in stem or len(stem) < 4:
            continue
        prefix, raw_name = stem.split("_", 1)
        if len(prefix) != 2:
            continue
        lang_code, gender_code = prefix[0], prefix[1]
        if lang_code not in LANG_METADATA or gender_code not in GENDER_MAP:
            # Deliberately exclude unsupported languages (e.g., es/fr/it/pt) without deleting disk assets.
            continue
        language, accent = LANG_METADATA[lang_code]
        voices.append(
            VoiceInfo(
                id=stem,
                name=raw_name.replace("_", " ").title(),
                lang_code=lang_code,
                language=language,
                accent=accent,
                gender=GENDER_MAP[gender_code],
                path=pt_file.resolve(),
            )
        )
    return voices


class VoiceRegistry:
    """Validated local registry exposing only supported English and Hindi voices."""

    def __init__(self, model_dir: Path | str) -> None:
        self.model_dir = Path(model_dir).resolve()
        self._voices: dict[str, VoiceInfo] = {
            v.id: v for v in discover_voices(self.model_dir)
        }

    def list_voices(self) -> list[VoiceInfo]:
        return list(self._voices.values())

    def to_dict_list(self) -> list[dict[str, str]]:
        return [v.to_dict() for v in self._voices.values()]

    def get(self, voice_id: str) -> VoiceInfo | None:
        return self._voices.get(voice_id)

    def resolve(self, voice_id: str | None, preferred_lang: str = "en") -> VoiceInfo:
        """Return requested voice if valid, or fall back to an existing verified voice."""
        if voice_id and voice_id in self._voices:
            return self._voices[voice_id]
        fallback_id = DEFAULT_VOICES.get(preferred_lang)
        if fallback_id and fallback_id in self._voices:
            return self._voices[fallback_id]
        if not self._voices:
            raise FileNotFoundError(f"No supported English/Hindi voices in {self.model_dir / 'voices'}")
        return next(iter(self._voices.values()))

    @staticmethod
    def preview_text_for(voice: VoiceInfo) -> str:
        tmpl = PREVIEW_TEXTS.get(voice.lang_code, PREVIEW_TEXTS["a"])
        spoken_name = HINDI_SPOKEN_NAMES.get(voice.id, voice.name) if voice.lang_code == "h" else voice.name
        return tmpl.replace("{name}", spoken_name)
