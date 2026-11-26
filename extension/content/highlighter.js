// Phase 6 non-destructive CSS.highlights sentence & English word renderer with respectful smart auto-scroll.

(() => {
  if (globalThis.MurmurHighlighter) return;

  const SENTENCE_HIGHLIGHT_NAME = "murmur-sentence";
  const WORD_HIGHLIGHT_NAME = "murmur-word";
  const ZERO_WIDTH_RE = /[\u200b\ufeff\u200e\u200f\u2060]/;

  let activeSentBg = "rgba(110, 82, 180, 0.17)";
  let activeWordBg = "rgba(110, 82, 180, 0.34)";

  function buildHighlightCss() {
    return `
      ::highlight(murmur-sentence) {
        background-color: ${activeSentBg};
        color: inherit;
      }
      ::highlight(murmur-word) {
        background-color: ${activeWordBg};
        color: inherit;
      }
    `;
  }

  function buildNormToRawMap(rawSlice, normText) {
    // Fast path when extractor output already matches segmenter normalized text 1:1.
    if (rawSlice === normText) return null;
    const map = new Array(normText.length + 1);
    let r = 0;
    let n = 0;
    while (n < normText.length && r < rawSlice.length) {
      const rCh = rawSlice[r];
      if (ZERO_WIDTH_RE.test(rCh)) {
        r += 1;
        continue;
      }
      const nCh = normText[n];
      if (nCh === " " && /\s/.test(rCh)) {
        map[n] = r;
        n += 1;
        while (r < rawSlice.length && /\s/.test(rawSlice[r])) r += 1;
        continue;
      }
      if (rCh === nCh) {
        map[n] = r;
        n += 1;
        r += 1;
      } else if (/\s/.test(rCh)) {
        r += 1;
      } else {
        map[n] = r;
        n += 1;
        r += 1;
      }
    }
    while (n <= normText.length) {
      map[n] = r;
      n += 1;
    }
    return map;
  }

  function mapSentenceSpanToRaw(segments, sentenceObj, charStart, charEnd) {
    if (!segments?.length || !sentenceObj || sentenceObj.origStart == null || sentenceObj.origEnd == null) {
      return null;
    }
    // Concatenate extractor rawText slice cleanly only when alignment fallback is needed.
    const origStart = sentenceObj.origStart;
    const origEnd = sentenceObj.origEnd;
    const normLen = sentenceObj.text ? sentenceObj.text.length : origEnd - origStart;
    if (origEnd - origStart === normLen) {
      return {
        rawStart: origStart + Math.max(0, charStart),
        rawEnd: Math.min(origEnd, origStart + Math.max(charStart, charEnd)),
      };
    }

    // Reconstruct rawSlice quickly from matching segments to handle newlines/zero-width characters cleanly.
    let rawSlice = "";
    let cursor = origStart;
    for (const seg of segments) {
      if (seg.textEnd <= origStart) continue;
      if (seg.textStart >= origEnd) break;
      if (seg.textStart > cursor) {
        rawSlice += " ".repeat(seg.textStart - cursor);
      }
      const s = Math.max(0, origStart - seg.textStart);
      const e = Math.min(seg.textEnd - seg.textStart, origEnd - seg.textStart);
      if (e > s) {
        rawSlice += seg.node.data.slice(seg.domStart + s, seg.domStart + e);
      }
      cursor = Math.min(origEnd, seg.textEnd);
    }
    if (cursor < origEnd) rawSlice += " ".repeat(origEnd - cursor);

    const map = buildNormToRawMap(rawSlice, sentenceObj.text || "");
    if (!map) {
      return {
        rawStart: origStart + Math.max(0, charStart),
        rawEnd: Math.min(origEnd, origStart + Math.max(charStart, charEnd)),
      };
    }
    const rStart = origStart + (map[Math.max(0, Math.min(charStart, map.length - 1))] ?? 0);
    const rEnd = origStart + (map[Math.max(0, Math.min(charEnd, map.length - 1))] ?? rawSlice.length);
    return rEnd > rStart ? { rawStart: rStart, rawEnd: rEnd } : null;
  }

  function createHighlighter() {
    const injectedStyles = new Map(); // root -> <style>
    const touchedWindows = new Set(); // Window objects whose CSS.highlights was set
    let activeSessionId = null;
    let lastNavSeq = 0;
    let lastScrolledSentence = -1;
    let userScrollPaused = false;
    let programmaticScrollUntil = 0;
    let currentSentenceRange = null;
    let currentWordRange = null;
    let cachedSentenceKey = null;
    let cachedRawSentenceRange = null;
    let scrollListenersAttached = false;

    function getHighlightApiForRange(range) {
      const doc = range?.startContainer?.ownerDocument || document;
      const win = doc.defaultView || window;
      return { doc, win, highlights: win.CSS?.highlights || null, HighlightCtor: win.Highlight || globalThis.Highlight };
    }

    function ensureStyleInRoot(root) {
      if (!root) return;
      if (injectedStyles.has(root)) {
        const existing = injectedStyles.get(root);
        if (existing?.isConnected) return;
      }
      const doc = root.nodeType === Node.DOCUMENT_NODE ? root : root.ownerDocument || document;
      const styleEl = doc.createElement("style");
      styleEl.setAttribute("data-murmur-ui", "1");
      styleEl.textContent = buildHighlightCss();
      if (root.nodeType === Node.DOCUMENT_NODE) {
        (root.head || root.documentElement)?.appendChild(styleEl);
      } else {
        // ShadowRoot
        root.appendChild(styleEl);
      }
      injectedStyles.set(root, styleEl);
    }

    function setThemeColors({ sentBg, wordBg } = {}) {
      if (sentBg) activeSentBg = sentBg;
      if (wordBg) activeWordBg = wordBg;
      const css = buildHighlightCss();
      for (const [, styleEl] of injectedStyles) {
        try {
          if (styleEl?.isConnected) styleEl.textContent = css;
        } catch {}
      }
    }

    function applyHighlightRange(name, range) {
      if (!range || !range.startContainer?.isConnected || !range.endContainer?.isConnected) return false;
      const { doc, win, highlights, HighlightCtor } = getHighlightApiForRange(range);
      if (!highlights || !HighlightCtor) return false;

      const root = range.startContainer.getRootNode?.();
      ensureStyleInRoot(root instanceof ShadowRoot ? root : doc);
      touchedWindows.add(win);
      highlights.set(name, new HighlightCtor(range));
      return true;
    }

    function clearWordOnly() {
      for (const win of touchedWindows) {
        try {
          win.CSS?.highlights?.delete(WORD_HIGHLIGHT_NAME);
        } catch {}
      }
      currentWordRange = null;
    }

    function clearHighlightEntriesOnly() {
      for (const win of touchedWindows) {
        try {
          win.CSS?.highlights?.delete(SENTENCE_HIGHLIGHT_NAME);
          win.CSS?.highlights?.delete(WORD_HIGHLIGHT_NAME);
        } catch {}
      }
      currentSentenceRange = null;
      currentWordRange = null;
      cachedSentenceKey = null;
      cachedRawSentenceRange = null;
    }

    function clear() {
      clearHighlightEntriesOnly();
      for (const [, styleEl] of injectedStyles) {
        try {
          styleEl.remove();
        } catch {}
      }
      injectedStyles.clear();
      touchedWindows.clear();
      activeSessionId = null;
      lastNavSeq = 0;
      lastScrolledSentence = -1;
      userScrollPaused = false;
    }

    function findScrollableContainer(node) {
      let cur = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        try {
          const st = (cur.ownerDocument?.defaultView || window).getComputedStyle(cur);
          if (
            (st.overflowY === "auto" || st.overflowY === "scroll") &&
            cur.scrollHeight > cur.clientHeight + 4
          ) {
            return cur;
          }
        } catch {}
        cur = cur.parentElement || (cur.getRootNode?.() instanceof ShadowRoot ? cur.getRootNode().host : null);
      }
      return null;
    }

    function scrollRangeIntoComfortZone(range) {
      if (!range || userScrollPaused) return;
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const win = (range.startContainer.ownerDocument || document).defaultView || window;
      const scrollBox = findScrollableContainer(range.startContainer);
      let minTop = 64;
      let maxBottom = win.innerHeight - 72;
      if (scrollBox) {
        const bRect = scrollBox.getBoundingClientRect();
        minTop = Math.max(minTop, bRect.top + 16);
        maxBottom = Math.min(maxBottom, bRect.bottom - 16);
      }

      if (rect.top >= minTop && rect.bottom <= maxBottom) {
        return; // Already comfortably visible; do not nudge viewport unnecessarily.
      }

      const reducedMotion = win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const anchor =
        range.startContainer.nodeType === Node.TEXT_NODE
          ? range.startContainer.parentElement
          : range.startContainer;
      if (anchor && typeof anchor.scrollIntoView === "function") {
        programmaticScrollUntil = performance.now() + 650;
        try {
          anchor.scrollIntoView({
            behavior: reducedMotion ? "auto" : "smooth",
            block: "center",
            inline: "nearest",
          });
        } catch {
          anchor.scrollIntoView(true);
        }
      }
    }

    function attachManualScrollDetectors() {
      if (scrollListenersAttached) return;
      scrollListenersAttached = true;

      const pauseAutoScroll = () => {
        if (!activeSessionId) return;
        userScrollPaused = true;
      };

      document.addEventListener("wheel", pauseAutoScroll, { capture: true, passive: true });
      document.addEventListener("touchmove", pauseAutoScroll, { capture: true, passive: true });
      document.addEventListener(
        "scroll",
        () => {
          if (!activeSessionId) return;
          if (performance.now() >= programmaticScrollUntil) {
            userScrollPaused = true;
          }
        },
        { capture: true, passive: true }
      );
      document.addEventListener(
        "keydown",
        (ev) => {
          if (!activeSessionId) return;
          if (ev.key === "PageDown" || ev.key === "PageUp" || ev.key === "Home" || ev.key === "End") {
            userScrollPaused = true;
          }
        },
        true
      );
    }

    function update(state, segments) {
      if (!state || state.status === "idle" || state.status === "stopped" || state.status === "error") {
        clear();
        return;
      }

      if (!segments?.length || state.highlightEnabled === false) {
        clearHighlightEntriesOnly();
        return;
      }

      attachManualScrollDetectors();

      const isNewSession = state.sessionId && state.sessionId !== activeSessionId;
      const isExplicitNav = (state.navSeq ?? 0) !== lastNavSeq;
      if (isNewSession || isExplicitNav) {
        activeSessionId = state.sessionId;
        lastNavSeq = state.navSeq ?? 0;
        userScrollPaused = false;
        if (isNewSession) lastScrolledSentence = -1;
      }

      const sIdx = state.currentSentenceIndex ?? 0;
      const sentObj = state.sentences?.[sIdx];
      if (!sentObj) {
        clearHighlightEntriesOnly();
        return;
      }

      const sKey = `${state.sessionId || ""}:${sIdx}:${sentObj.origStart}:${sentObj.origEnd}`;
      const reuseSentence =
        cachedSentenceKey === sKey &&
        cachedRawSentenceRange?.startContainer?.isConnected &&
        cachedRawSentenceRange?.endContainer?.isConnected;

      if (reuseSentence) {
        clearWordOnly();
      } else {
        clearHighlightEntriesOnly();
        const sRange = globalThis.MurmurExtractor?.resolveDomRange(segments, sentObj.origStart, sentObj.origEnd);
        if (sRange) {
          if (applyHighlightRange(SENTENCE_HIGHLIGHT_NAME, sRange)) {
            currentSentenceRange = sRange;
            cachedSentenceKey = sKey;
            cachedRawSentenceRange = sRange;
          }
          const shouldScroll =
            state.autoScroll !== false &&
            !userScrollPaused &&
            !state.isPreview &&
            (state.status === "playing" || isExplicitNav) &&
            (sIdx !== lastScrolledSentence || isExplicitNav);

          if (shouldScroll) {
            lastScrolledSentence = sIdx;
            scrollRangeIntoComfortZone(sRange);
          }
        }
      }

      // Highlight spoken word only for active English reading (Hindi word spans are intentionally omitted).
      const isEnglishVoice = !String(state.voiceId || "").startsWith("h");
      const word = state.currentWord;
      if (
        isEnglishVoice &&
        !state.isPreview &&
        state.status === "playing" &&
        word &&
        word.charEnd > word.charStart
      ) {
        const span = mapSentenceSpanToRaw(segments, sentObj, word.charStart, word.charEnd);
        if (span) {
          const wRange = globalThis.MurmurExtractor?.resolveDomRange(segments, span.rawStart, span.rawEnd);
          if (wRange && applyHighlightRange(WORD_HIGHLIGHT_NAME, wRange)) {
            currentWordRange = wRange;
          }
        }
      }
    }

    function getDebugState() {
      return {
        supported: Boolean(globalThis.CSS?.highlights && globalThis.Highlight),
        sentenceText: currentSentenceRange ? currentSentenceRange.toString() : null,
        wordText: currentWordRange ? currentWordRange.toString() : null,
        userScrollPaused,
        lastScrolledSentence,
        injectedStyleCount: injectedStyles.size,
        touchedWindowCount: touchedWindows.size,
      };
    }

    return {
      update,
      clear,
      setThemeColors,
      getDebugState,
    };
  }

  globalThis.MurmurHighlighter = createHighlighter();
})();
