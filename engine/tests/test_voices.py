"""Unit tests for automatic local voice discovery and human-friendly Hindi voice names."""

from pathlib import Path
import shutil
import sys

ENGINE_ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ENGINE_ROOT.parent / "model"
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.voices import VoiceRegistry  # noqa: E402


def test_discovers_only_english_and_hindi_voices_with_friendly_names():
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
    expected_hindi = {"hf_meera", "hf_kavya", "hm_kabir", "hm_rohan"}
    assert expected_english.issubset(ids)
    assert expected_hindi.issubset(ids)
    assert {v.lang for v in voices} == {"en", "hi"}
    assert sum(1 for v in voices if v.lang == "en") == 28
    assert sum(1 for v in voices if v.lang == "hi") == 4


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


def test_voice_metadata_legacy_aliases_and_fallback_resolution():
    registry = VoiceRegistry(MODEL_DIR)
    meera = registry.get("hf_meera")
    assert meera is not None
    assert meera.name == "Meera"
    assert meera.language == "Hindi"
    assert meera.accent == "Indian"
    assert meera.gender == "female"
    meera_prev = registry.preview_text_for(meera)
    assert "नमस्ते" in meera_prev and "मीरा" in meera_prev and "सकती" in meera_prev

    kabir = registry.get("hm_kabir")
    assert kabir is not None and kabir.name == "Kabir" and kabir.gender == "male"
    kabir_prev = registry.preview_text_for(kabir)
    assert "कबीर" in kabir_prev and "सकता" in kabir_prev

    bf = registry.get("bf_emma")
    assert bf is not None
    assert bf.language == "English"
    assert bf.accent == "British"
    assert bf.gender == "female"
    bf_prev = registry.preview_text_for(bf)
    assert "Emma" in bf_prev and "!" not in bf_prev and len(bf_prev.split()) >= 10

    # Legacy IDs resolve cleanly to renamed Hindi voices, and unknown IDs fall back safely
    assert registry.resolve("hf_alpha").id == "hf_meera"
    assert registry.resolve("hm_omega").id == "hm_kabir"
    assert registry.resolve("nonexistent_voice_id").id == "af_heart"
