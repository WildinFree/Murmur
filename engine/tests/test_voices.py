"""Unit tests for automatic local voice discovery across all Kokoro .pt assets."""

from pathlib import Path
import shutil
import sys

ENGINE_ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ENGINE_ROOT.parent / "model"
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.voices import VoiceRegistry  # noqa: E402


def test_discovers_all_voices_including_newer_english_and_multilingual():
    registry = VoiceRegistry(MODEL_DIR)
    voices = registry.list_voices()
    ids = {v.id for v in voices}

    expected_english = {
        "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore",
        "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
        "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam",
        "am_michael", "am_onyx", "am_puck", "am_santa",
        "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
        "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
    }
    assert expected_english.issubset(ids)
    en_count = sum(1 for v in voices if v.lang == "en")
    hi_count = sum(1 for v in voices if v.lang == "hi")
    assert en_count >= 28
    assert hi_count >= 4

    for other_id, expected_lang in (
        ("hf_alpha", "Hindi"),
        ("hf_beta", "Hindi"),
        ("hm_omega", "Hindi"),
        ("hm_psi", "Hindi"),
        ("ef_dora", "Spanish"),
        ("ff_siwis", "French"),
        ("im_nicola", "Italian"),
        ("pf_dora", "Portuguese"),
    ):
        v = registry.get(other_id)
        assert v is not None, f"Missing auto-discovered voice: {other_id}"
        assert v.language == expected_lang


def test_auto_discovers_arbitrary_dropped_pt_files(tmp_path: Path):
    model_dir = tmp_path / "model"
    voices_dir = model_dir / "voices"
    voices_dir.mkdir(parents=True)

    sample_src = next((MODEL_DIR / "voices").glob("af_*.pt"))
    shutil.copy2(sample_src, voices_dir / "af_heart.pt")
    shutil.copy2(sample_src, voices_dir / "jf_alpha.pt")
    shutil.copy2(sample_src, voices_dir / "narrator_warm.pt")

    registry = VoiceRegistry(model_dir)
    ids = {v.id for v in registry.list_voices()}
    assert ids == {"af_heart", "jf_alpha", "narrator_warm"}
    assert registry.get("jf_alpha").language == "Japanese"
    assert registry.get("narrator_warm").lang == "custom"

    # Hot-dropping a new file works cleanly via refresh()/resolve()
    shutil.copy2(sample_src, voices_dir / "bf_horizon.pt")
    resolved = registry.resolve("bf_horizon")
    assert resolved.id == "bf_horizon"
    assert resolved.language == "English"
    assert resolved.accent == "British"


def test_voice_metadata_and_fallback_resolution():
    registry = VoiceRegistry(MODEL_DIR)
    hf = registry.get("hf_alpha")
    assert hf is not None
    assert hf.language == "Hindi"
    assert hf.accent == "Indian"
    assert hf.gender == "female"
    hf_prev = registry.preview_text_for(hf)
    assert "नमस्ते" in hf_prev and "अल्फ़ा" in hf_prev and "सकती" in hf_prev and len(hf_prev.split()) >= 8

    hm = registry.get("hm_omega")
    assert hm is not None and hm.gender == "male"
    assert "सकता" in registry.preview_text_for(hm)

    bf = registry.get("bf_emma")
    assert bf is not None
    assert bf.language == "English"
    assert bf.accent == "British"
    assert bf.gender == "female"
    bf_prev = registry.preview_text_for(bf)
    assert "Emma" in bf_prev and "!" not in bf_prev and len(bf_prev.split()) >= 10

    fallback = registry.resolve("nonexistent_voice_id")
    assert fallback.id == "af_heart"
