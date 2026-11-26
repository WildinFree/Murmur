"""Unit tests for text normalization, offset mapping, Hindi danda splitting, and inference chunking."""

from pathlib import Path
import sys

ENGINE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ENGINE_ROOT))

from murmur_engine.segmenter import detect_script, segment_text  # noqa: E402


def test_english_abbreviations_decimals_and_offsets():
    raw = "  Dr. Smith read v1.0 of node.js at 3.14 p.m.  Then he said, \"Works great!\"  Next line."
    sentences = segment_text(raw)
    assert len(sentences) == 3
    assert sentences[0].text == "Dr. Smith read v1.0 of node.js at 3.14 p.m."
    assert sentences[1].text == 'Then he said, "Works great!"'
    assert sentences[2].text == "Next line."

    for s in sentences:
        sliced = raw[s.orig_start : s.orig_end]
        assert sliced.strip() != ""
        assert s.text.split()[0] in sliced
        assert s.text.split()[-1] in sliced

    mid = segment_text("We met at 3.14 p.m. for coffee.")
    assert len(mid) == 1


def test_hindi_devanagari_danda_and_mixed_script():
    raw = "यह पहला वाक्य है।\nआज हम Chrome Extension और WebSocket API देखेंगे॥ अंतिम वाक्य!"
    sentences = segment_text(raw)
    assert len(sentences) == 3
    assert sentences[0].text == "यह पहला वाक्य है।"
    assert sentences[0].script == "devanagari"
    assert sentences[1].text == "आज हम Chrome Extension और WebSocket API देखेंगे॥"
    assert sentences[1].script == "mixed"
    assert sentences[2].text == "अंतिम वाक्य!"


def test_long_logical_sentence_splits_into_multiple_inference_chunks():
    long_sentence = (
        "When reading dense technical documentation across multiple browser tabs, "
        "a single long logical sentence with several subordinate clauses, parenthetical notes, "
        "enumerated specifications, and detailed architectural explanations should remain one "
        "logical unit for highlighting and previous or next sentence navigation, even if the "
        "underlying synthesis engine must divide it cleanly at clause boundaries."
    )
    sentences = segment_text(long_sentence, max_chunk_chars=160, first_chunk_chars=120)
    assert len(sentences) == 1
    logical = sentences[0]
    assert len(logical.chunks) >= 3
    assert all(c.sentence_index == 0 for c in logical.chunks)
    assert [c.chunk_index for c in logical.chunks] == list(range(len(logical.chunks)))
    assert len(logical.chunks[0].text) <= 120
    # Reconstructed chunk spans must align cleanly inside logical.text
    for c in logical.chunks:
        assert logical.text[c.rel_start : c.rel_end] == c.text


def test_paragraph_heading_does_not_fuse_and_zero_width_removed():
    raw = "Overview\u200b\nThis sentence follows a heading without period."
    sentences = segment_text(raw)
    assert [s.text for s in sentences] == [
        "Overview",
        "This sentence follows a heading without period.",
    ]
    assert detect_script("Plain English") == "latin"
