"""Unit tests for strict local English/Hindi voice discovery."""

from pathlib import Path
import sys

ENGINE_ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ENGINE_ROOT.parent / "model"
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.voices import VoiceRegistry  # noqa: E402


def test_discovers_only_english_and_hindi_voices():
    registry = VoiceRegistry(MODEL_DIR)
    voices = registry.list_voices()
    ids = {v.id for v in voices}

    expected_stock = {
        "af_bella",
        "af_heart",
        "af_nicole",
        "af_sarah",
        "am_adam",
        "am_michael",
        "bf_emma",
        "bm_george",
        "hf_alpha",
    }
    assert expected_stock.issubset(ids)
    assert all(v.lang_code in ("a", "b", "h") and v.gender in ("female", "male") for v in voices)
    # Out-of-scope disk voices remain hidden from UI registry
    for excluded in ("ef_dora", "ff_siwis", "im_nicola", "pf_dora"):
        assert registry.get(excluded) is None


def test_voice_metadata_and_fallback_resolution():
    registry = VoiceRegistry(MODEL_DIR)
    hf = registry.get("hf_alpha")
    assert hf is not None
    assert hf.language == "Hindi"
    assert hf.accent == "Indian"
    assert hf.gender == "female"
    hf_prev = registry.preview_text_for(hf)
    assert "नमस्ते" in hf_prev and "अल्फ़ा" in hf_prev and len(hf_prev.split()) >= 8

    bf = registry.get("bf_emma")
    assert bf is not None
    assert bf.language == "English"
    assert bf.accent == "British"
    assert bf.gender == "female"
    bf_prev = registry.preview_text_for(bf)
    assert "Emma" in bf_prev and "!" not in bf_prev and len(bf_prev.split()) >= 10

    # Unknown or excluded voice falls back safely to default verified voice
    fallback = registry.resolve("ef_dora")
    assert fallback.id == "af_heart"
    assert registry.resolve("hf_alpha").id == "hf_alpha"
