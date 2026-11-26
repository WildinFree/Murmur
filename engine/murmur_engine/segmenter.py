"""Language-aware text normalization, logical sentence splitting, and inference chunking."""

from __future__ import annotations

from dataclasses import dataclass
import re

# Safe character budget per inference pass: shorter chunk 0 minimizes TTFA; <=220 bounds interruption latency.
DEFAULT_MAX_CHUNK_CHARS = 220
FIRST_CHUNK_FAST_CHARS = 105

ZERO_WIDTH_CHARS = frozenset("\u200b\ufeff\u200e\u200f\u2060")
SENTENCE_ENDERS = frozenset(".!?।॥…")
CLOSING_TRAILERS = frozenset('"\'”’)]}»')

ALWAYS_NON_BREAKING_ABBREVS = frozenset(
    {
        "mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "st.", "vs.",
        "e.g.", "i.e.", "fig.", "no.", "inc.", "ltd.", "dept.", "est.", "approx.",
        "jan.", "feb.", "mar.", "apr.", "aug.", "sept.", "sep.", "oct.", "nov.", "dec.",
    }
)
ENDABLE_ABBREVS = frozenset({"a.m.", "p.m.", "etc."})

DEVANAGARI_CHAR_RE = re.compile(r"[\u0900-\u097F]")
LATIN_CHAR_RE = re.compile(r"[A-Za-z]")
MULTI_NEWLINE_RE = re.compile(r"\n+")


@dataclass(frozen=True, slots=True)
class InferenceChunk:
    """Single synthesis chunk belonging to one parent logical sentence."""

    sentence_index: int
    chunk_index: int
    total_chunks: int
    text: str
    rel_start: int
    rel_end: int


@dataclass(frozen=True, slots=True)
class LogicalSentence:
    """User-facing sentence unit for navigation, highlighting, and DOM offset mapping."""

    index: int
    text: str
    orig_start: int
    orig_end: int
    script: str
    chunks: tuple[InferenceChunk, ...]


def detect_script(text: str) -> str:
    """Classify dominant script ('devanagari', 'latin', or 'mixed') for routing & diagnostics."""
    has_dev = bool(DEVANAGARI_CHAR_RE.search(text))
    has_lat = bool(LATIN_CHAR_RE.search(text))
    if has_dev and has_lat:
        return "mixed"
    if has_dev:
        return "devanagari"
    return "latin"


def _collapse_span_whitespace(raw_text: str, start: int, end: int) -> tuple[str, int, int]:
    """Normalize internal whitespace for raw_text[start:end] while returning trimmed raw bounds."""
    while start < end and (raw_text[start].isspace() or raw_text[start] in ZERO_WIDTH_CHARS):
        start += 1
    while end > start and (raw_text[end - 1].isspace() or raw_text[end - 1] in ZERO_WIDTH_CHARS):
        end -= 1
    if start >= end:
        return "", start, start

    out: list[str] = []
    in_space = False
    for ch in raw_text[start:end]:
        if ch in ZERO_WIDTH_CHARS:
            continue
        if ch.isspace():
            if not in_space:
                out.append(" ")
                in_space = True
        else:
            out.append(ch)
            in_space = False
    return "".join(out), start, end


def _is_sentence_boundary(text: str, punct_idx: int) -> bool:
    """Return True if text[punct_idx] ends a logical sentence rather than abbreviation/decimal/URL."""
    ch = text[punct_idx]
    if ch in "! । ॥ …".split():
        return True
    if ch == "?":
        return True
    if ch != ".":
        return False

    # Look ahead: decimals/URLs/domains like 3.14 or node.js have non-space immediately after '.'
    next_idx = punct_idx + 1
    while next_idx < len(text) and text[next_idx] in CLOSING_TRAILERS:
        next_idx += 1
    if next_idx < len(text) and not text[next_idx].isspace():
        return False

    # Extract preceding word token up to whitespace
    tok_start = punct_idx
    while tok_start > 0 and not text[tok_start - 1].isspace():
        tok_start -= 1
    token = text[tok_start : punct_idx + 1].lstrip("\"'([")
    low = token.lower()

    if low in ALWAYS_NON_BREAKING_ABBREVS:
        return False
    if low in ENDABLE_ABBREVS:
        # Split after a.m./p.m./etc. only when the next non-space token starts capitalized (new sentence).
        after = next_idx
        while after < len(text) and text[after].isspace():
            after += 1
        return after < len(text) and text[after].isupper()
    # Single-letter initials like "A." or "U.S." stay non-breaking mid-sentence.
    if len(low) == 2 and low[0].isalpha():
        return False
    if "." in low[:-1] and all(len(part) <= 2 for part in low[:-1].split(".") if part):
        return False
    return True


def split_paragraph_sentences(raw_text: str, p_start: int, p_end: int) -> list[tuple[str, int, int]]:
    """Split one raw paragraph slice into trimmed (norm_text, orig_start, orig_end) sentences."""
    results: list[tuple[str, int, int]] = []
    cur_start = p_start
    i = p_start
    while i < p_end:
        ch = raw_text[i]
        if ch in SENTENCE_ENDERS and _is_sentence_boundary(raw_text, i):
            end = i + 1
            while end < p_end and (raw_text[end] in SENTENCE_ENDERS or raw_text[end] in CLOSING_TRAILERS):
                end += 1
            norm, s_orig, e_orig = _collapse_span_whitespace(raw_text, cur_start, end)
            if norm:
                results.append((norm, s_orig, e_orig))
            cur_start = end
            i = end
            continue
        i += 1

    if cur_start < p_end:
        norm, s_orig, e_orig = _collapse_span_whitespace(raw_text, cur_start, p_end)
        if norm:
            results.append((norm, s_orig, e_orig))
    return results


def _find_split_point(text: str, start: int, max_len: int) -> int:
    """Choose a natural clause or word boundary within [start + 1, min(len, start + max_len)]."""
    limit = min(len(text), start + max_len)
    if limit == len(text):
        return limit

    min_acceptable = start + max(30, max_len // 3)
    # Prefer clause breaks first: semicolon/colon/em-dash, then comma, then space
    for separators in (("; ", ": ", " — ", " – ", " - "), (", ", "، "), (" ",)):
        best = -1
        for sep in separators:
            pos = text.rfind(sep, min_acceptable, limit)
            if pos != -1:
                candidate = pos + len(sep)
                if candidate > best:
                    best = candidate
        if best != -1:
            return best

    # Fallback: hard break at limit if an unbroken token exceeds max_len
    return limit


def chunk_logical_sentence(
    sentence_index: int,
    sentence_text: str,
    max_chunk_chars: int = DEFAULT_MAX_CHUNK_CHARS,
    first_chunk_chars: int = FIRST_CHUNK_FAST_CHARS,
) -> tuple[InferenceChunk, ...]:
    """Split a long logical sentence into inference chunks while preserving relative offsets."""
    if not sentence_text:
        return ()

    # Prioritize shorter chunk 0 on sentence 0 for fast time-to-first-audio.
    initial_budget = first_chunk_chars if sentence_index == 0 else max_chunk_chars
    if len(sentence_text) <= initial_budget:
        return (
            InferenceChunk(
                sentence_index=sentence_index,
                chunk_index=0,
                total_chunks=1,
                text=sentence_text,
                rel_start=0,
                rel_end=len(sentence_text),
            ),
        )

    spans: list[tuple[int, int, str]] = []
    pos = 0
    while pos < len(sentence_text):
        while pos < len(sentence_text) and sentence_text[pos].isspace():
            pos += 1
        if pos >= len(sentence_text):
            break
        budget = initial_budget if len(spans) == 0 else max_chunk_chars
        end = _find_split_point(sentence_text, pos, budget)
        trimmed_end = end
        while trimmed_end > pos and sentence_text[trimmed_end - 1].isspace():
            trimmed_end -= 1
        if trimmed_end > pos:
            spans.append((pos, trimmed_end, sentence_text[pos:trimmed_end]))
        pos = end

    total = len(spans)
    return tuple(
        InferenceChunk(
            sentence_index=sentence_index,
            chunk_index=idx,
            total_chunks=total,
            text=chunk_txt,
            rel_start=rel_s,
            rel_end=rel_e,
        )
        for idx, (rel_s, rel_e, chunk_txt) in enumerate(spans)
    )


def segment_text(
    raw_text: str,
    max_chunk_chars: int = DEFAULT_MAX_CHUNK_CHARS,
    first_chunk_chars: int = FIRST_CHUNK_FAST_CHARS,
) -> list[LogicalSentence]:
    """Segment raw webpage/user text into logical sentences and bounded inference chunks."""
    if not raw_text or not raw_text.strip():
        return []

    paragraphs: list[tuple[int, int]] = []
    last = 0
    for match in MULTI_NEWLINE_RE.finditer(raw_text):
        if match.start() > last:
            paragraphs.append((last, match.start()))
        last = match.end()
    if last < len(raw_text):
        paragraphs.append((last, len(raw_text)))

    sentences: list[LogicalSentence] = []
    for p_start, p_end in paragraphs:
        for norm_text, orig_start, orig_end in split_paragraph_sentences(raw_text, p_start, p_end):
            s_idx = len(sentences)
            chunks = chunk_logical_sentence(
                sentence_index=s_idx,
                sentence_text=norm_text,
                max_chunk_chars=max_chunk_chars,
                first_chunk_chars=first_chunk_chars,
            )
            if chunks:
                sentences.append(
                    LogicalSentence(
                        index=s_idx,
                        text=norm_text,
                        orig_start=orig_start,
                        orig_end=orig_end,
                        script=detect_script(norm_text),
                        chunks=chunks,
                    )
                )
    return sentences
