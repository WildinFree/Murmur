// Phase 5 interactive Region Selection mode: live semantic block hover outline,
// keyboard widen/narrow, open Shadow DOM + same-origin iframe piercing, and click confirmation.

(() => {
  if (globalThis.MurmurRegionPicker) return;

  const SEMANTIC_CONTAINERS = new Set([
    "ARTICLE", "MAIN", "SECTION", "BLOCKQUOTE", "P", "LI", "PRE",
    "H1", "H2", "H3", "H4", "H5", "H6", "TD", "DD", "FIGCAPTION",
  ]);

  const REGION_LABELS = Object.freeze({
    ARTICLE: "Article",
    MAIN: "Main content",
    SECTION: "Section",
    BLOCKQUOTE: "Quote",
    P: "Paragraph",
    LI: "List item",
    PRE: "Code block",
    H1: "Heading",
    H2: "Heading",
    H3: "Heading",
    H4: "Heading",
    H5: "Heading",
    H6: "Heading",
    TD: "Table cell",
    DD: "Description",
    FIGCAPTION: "Caption",
    DIV: "Section",
    BODY: "Page",
  });

  function formatRegionLabel(tag) {
    return REGION_LABELS[tag] || "Section";
  }

  function deepElementFromPoint(x, y, doc = document) {
    let el = null;
    try {
      el = doc.elementFromPoint(x, y);
    } catch {
      return { el: null, crossOriginFrame: false };
    }
    if (!el || globalThis.MurmurExtractor.isOwnUiElement(el)) {
      return { el: null, crossOriginFrame: false };
    }

    // Recurse into accessible open Shadow DOMs or same-origin iframes cleanly.
    while (el) {
      if (el.shadowRoot && typeof el.shadowRoot.elementFromPoint === "function") {
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (inner && inner !== el && !globalThis.MurmurExtractor.isOwnUiElement(inner)) {
          el = inner;
          continue;
        }
      }
      if (el.tagName === "IFRAME") {
        const rect = el.getBoundingClientRect();
        try {
          const idoc = el.contentDocument;
          if (!idoc) {
            return { el, crossOriginFrame: true };
          }
          const nested = deepElementFromPoint(x - rect.left, y - rect.top, idoc);
          return nested.el ? nested : { el: idoc.body, crossOriginFrame: false, hostIframe: el };
        } catch {
          return { el, crossOriginFrame: true };
        }
      }
      break;
    }
    return { el, crossOriginFrame: false };
  }

  function buildCandidateChain(leafEl) {
    const chain = [];
    let cur = leafEl;
    while (cur && cur.nodeType === Node.ELEMENT_NODE) {
      const tag = cur.tagName;
      if (tag === "HTML") break;
      if (tag === "BODY") {
        if (cur.ownerDocument !== document && (cur.innerText || "").trim().length >= 8) {
          chain.push(cur);
        }
        break;
      }
      if (!globalThis.MurmurExtractor.isExcludedElement(cur, "region", cur)) {
        const textLen = (cur.innerText || cur.textContent || "").trim().length;
        if (textLen >= 8 && (SEMANTIC_CONTAINERS.has(tag) || tag === "DIV")) {
          chain.push(cur);
        }
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode?.();
        cur = root instanceof ShadowRoot ? root.host : null;
      }
    }
    if (chain.length === 0 && leafEl && leafEl.tagName !== "HTML" && leafEl.tagName !== "BODY") {
      chain.push(leafEl);
    }
    return chain;
  }

  function createPickerController() {
    let active = false;
    let onConfirmCb = null;
    let onCancelCb = null;
    let hostEl = null;
    let regionRootEl = null;
    let boxEl = null;
    let hintEl = null;
    let statusPillEl = null;
    let widenBtn = null;
    let narrowBtn = null;
    let currentPrefs = { palette: "expressive-lilac", themeMode: "system" };

    let candidates = [];
    let candidateIdx = 0;
    let hoverCrossOrigin = false;
    let lastMouseX = 0;
    let lastMouseY = 0;
    let rafPending = false;
    let attachedFrameDocs = [];

    const REGION_OVERLAY_CSS = `
      .murmur-region-root {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483645;
      }
      .murmur-box {
        position: fixed;
        z-index: 2147483645;
        pointer-events: none;
        border: 2px solid var(--murmur-region-outline, #6750a4);
        background: var(--murmur-region-fill, rgba(103, 80, 164, 0.14));
        border-radius: var(--md-sys-shape-corner-small, 12px);
        box-sizing: border-box;
        display: none;
        transition: border-color 140ms ease, background-color 140ms ease;
      }
      .murmur-box.blocked {
        border-color: var(--md-sys-color-error, #b3261e);
        background: color-mix(in srgb, var(--md-sys-color-error, #b3261e) 16%, transparent);
      }
      .murmur-cue {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        width: max-content;
        max-width: calc(100vw - 24px);
        z-index: 2147483647;
        pointer-events: auto;
      }
      .murmur-cue button:disabled {
        opacity: 0.45;
        cursor: default;
      }
    `;

    function applyPrefs(prefs) {
      if (prefs && typeof prefs === "object") {
        currentPrefs = { ...currentPrefs, ...prefs };
      }
      if (regionRootEl && globalThis.MurmurContentUi?.applyThemeToRoot) {
        globalThis.MurmurContentUi.applyThemeToRoot(regionRootEl, currentPrefs);
      }
    }

    function onTopPointerMove(ev) {
      lastMouseX = ev.clientX;
      lastMouseY = ev.clientY;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(updateHoverFromPoint);
      }
    }

    function attachSameOriginFrameListeners() {
      attachedFrameDocs = [];
      const walkFrames = (doc) => {
        let frames = [];
        try {
          frames = Array.from(doc.querySelectorAll("iframe"));
        } catch {
          return;
        }
        for (const frame of frames) {
          try {
            const idoc = frame.contentDocument;
            if (!idoc) continue;
            const frameMove = (ev) => {
              const fr = frame.getBoundingClientRect();
              lastMouseX = fr.left + ev.clientX;
              lastMouseY = fr.top + ev.clientY;
              if (!rafPending) {
                rafPending = true;
                requestAnimationFrame(updateHoverFromPoint);
              }
            };
            idoc.addEventListener("mousemove", frameMove, true);
            idoc.addEventListener("mouseover", frameMove, true);
            idoc.addEventListener("click", onClick, true);
            idoc.addEventListener("keydown", onKeyDown, true);
            attachedFrameDocs.push({ idoc, frameMove });
            walkFrames(idoc);
          } catch {}
        }
      };
      walkFrames(document);
    }

    function detachSameOriginFrameListeners() {
      for (const { idoc, frameMove } of attachedFrameDocs) {
        try {
          idoc.removeEventListener("mousemove", frameMove, true);
          idoc.removeEventListener("mouseover", frameMove, true);
          idoc.removeEventListener("click", onClick, true);
          idoc.removeEventListener("keydown", onKeyDown, true);
        } catch {}
      }
      attachedFrameDocs = [];
    }

    function ensureOverlayDom() {
      if (hostEl && hostEl.isConnected) return;
      hostEl = document.createElement("div");
      hostEl.id = "murmur-region-host";
      hostEl.setAttribute("data-murmur-ui", "1");
      const shadow = hostEl.attachShadow({ mode: "open" });

      regionRootEl = document.createElement("div");
      regionRootEl.className = "murmur-surface murmur-region-root";

      if (globalThis.MurmurContentUi?.adoptDesignStyles) {
        globalThis.MurmurContentUi.adoptDesignStyles(shadow, REGION_OVERLAY_CSS).catch(() => {});
      } else {
        const style = document.createElement("style");
        style.textContent = REGION_OVERLAY_CSS;
        shadow.appendChild(style);
      }

      boxEl = document.createElement("div");
      boxEl.className = "murmur-box";

      statusPillEl = document.createElement("div");
      statusPillEl.className = "murmur-cue m-region-cue";
      statusPillEl.setAttribute("role", "dialog");
      statusPillEl.setAttribute("aria-label", "Region selection controls");

      hintEl = document.createElement("span");
      hintEl.textContent = "Hover any section and click to read";

      widenBtn = document.createElement("button");
      widenBtn.className = "m-btn";
      widenBtn.textContent = "↑ Widen";
      widenBtn.type = "button";
      widenBtn.disabled = true;

      narrowBtn = document.createElement("button");
      narrowBtn.className = "m-btn";
      narrowBtn.textContent = "↓ Narrow";
      narrowBtn.type = "button";
      narrowBtn.disabled = true;

      const cancelBtn = document.createElement("button");
      cancelBtn.textContent = "Cancel (Esc)";
      cancelBtn.className = "m-btn primary cancel";
      cancelBtn.type = "button";

      widenBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        adjustCandidateDepth(1);
      });
      narrowBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        adjustCandidateDepth(-1);
      });
      cancelBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      });

      statusPillEl.append(hintEl, widenBtn, narrowBtn, cancelBtn);
      regionRootEl.append(boxEl, statusPillEl);
      shadow.append(regionRootEl);
      applyPrefs(currentPrefs);
      document.documentElement.appendChild(hostEl);
    }

    function currentCandidate() {
      return candidates[candidateIdx] || null;
    }

    function getAbsoluteRectForElement(el) {
      const rect = el.getBoundingClientRect();
      // If inside same-origin iframe, offset by hosting <iframe> viewport rect.
      let left = rect.left;
      let top = rect.top;
      let curDoc = el.ownerDocument;
      while (curDoc && curDoc !== document) {
        const frameEl = curDoc.defaultView?.frameElement;
        if (!frameEl) break;
        const fr = frameEl.getBoundingClientRect();
        left += fr.left;
        top += fr.top;
        curDoc = frameEl.ownerDocument;
      }
      return { left, top, width: rect.width, height: rect.height };
    }

    function paintHighlight() {
      if (!active || !boxEl) return;
      const el = currentCandidate();
      widenBtn.disabled = candidateIdx >= candidates.length - 1;
      narrowBtn.disabled = candidateIdx <= 0;

      if (hoverCrossOrigin) {
        const target = el ? getAbsoluteRectForElement(el) : null;
        if (target) {
          boxEl.style.display = "block";
          boxEl.className = "murmur-box blocked";
          boxEl.style.left = `${target.left}px`;
          boxEl.style.top = `${target.top}px`;
          boxEl.style.width = `${target.width}px`;
          boxEl.style.height = `${target.height}px`;
        }
        hintEl.textContent = "Cross-origin iframe cannot be accessed directly";
        return;
      }

      if (!el || !el.isConnected) {
        boxEl.style.display = "none";
        hintEl.textContent = "Hover any text block and click to read";
        return;
      }

      const abs = getAbsoluteRectForElement(el);
      boxEl.style.display = "block";
      boxEl.className = "murmur-box";
      boxEl.style.left = `${Math.max(0, abs.left)}px`;
      boxEl.style.top = `${Math.max(0, abs.top)}px`;
      boxEl.style.width = `${Math.max(8, abs.width)}px`;
      boxEl.style.height = `${Math.max(8, abs.height)}px`;

      const extracted = globalThis.MurmurExtractor.extractFromRegion(el);
      const areaLabel = formatRegionLabel(el.tagName);
      const wordLabel = `${extracted.wordCount} ${extracted.wordCount === 1 ? "word" : "words"}`;
      hintEl.textContent = extracted.wordCount > 0
        ? `${areaLabel} · ${wordLabel} · Click to read`
        : `${areaLabel} · No readable text`;
    }

    function adjustCandidateDepth(delta) {
      if (!candidates.length) return;
      candidateIdx = Math.max(0, Math.min(candidates.length - 1, candidateIdx + delta));
      paintHighlight();
    }

    function updateHoverFromPoint() {
      rafPending = false;
      if (!active) return;
      const hit = deepElementFromPoint(lastMouseX, lastMouseY, document);
      hoverCrossOrigin = Boolean(hit.crossOriginFrame);
      if (hoverCrossOrigin) {
        candidates = hit.el ? [hit.el] : [];
        candidateIdx = 0;
        paintHighlight();
        return;
      }
      if (!hit.el) {
        // Keep current selection when pointer rests on the Region control pill itself.
        const raw = document.elementFromPoint(lastMouseX, lastMouseY);
        if (raw && raw.id === "murmur-region-host") return;
        candidates = [];
        candidateIdx = 0;
        paintHighlight();
        return;
      }
      candidates = buildCandidateChain(hit.el);
      candidateIdx = 0;
      paintHighlight();
    }

    function confirmSelection() {
      if (hoverCrossOrigin) return;
      const el = currentCandidate();
      if (!el) return;
      const extracted = globalThis.MurmurExtractor.extractFromRegion(el);
      if (!extracted.rawText) {
        hintEl.textContent = "Selected region has no readable text";
        return;
      }
      const cb = onConfirmCb;
      stop();
      cb?.({ ...extracted, rootElement: el });
    }

    function onClick(ev) {
      if (!active) return;
      const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
      if (path.some((n) => n === statusPillEl || n?.id === "murmur-region-host")) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      confirmSelection();
    }

    function onKeyDown(ev) {
      if (!active) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        adjustCandidateDepth(1);
      } else if (ev.key === "ArrowDown") {
        ev.preventDefault();
        adjustCandidateDepth(-1);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        confirmSelection();
      }
    }

    function onScrollOrResize() {
      if (active) paintHighlight();
    }

    function start({ onConfirm, onCancel }) {
      if (active) return;
      active = true;
      onConfirmCb = onConfirm;
      onCancelCb = onCancel;
      candidates = [];
      candidateIdx = 0;
      hoverCrossOrigin = false;
      ensureOverlayDom();
      document.documentElement.style.cursor = "crosshair";
      document.addEventListener("mousemove", onTopPointerMove, true);
      document.addEventListener("mouseover", onTopPointerMove, true);
      document.addEventListener("click", onClick, true);
      document.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
      window.addEventListener("resize", onScrollOrResize, { passive: true });
      attachSameOriginFrameListeners();
    }

    function stop() {
      if (!active) return;
      active = false;
      rafPending = false;
      document.documentElement.style.cursor = "";
      document.removeEventListener("mousemove", onTopPointerMove, true);
      document.removeEventListener("mouseover", onTopPointerMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      detachSameOriginFrameListeners();
      if (hostEl && hostEl.isConnected) {
        hostEl.remove();
      }
      hostEl = null;
      regionRootEl = null;
      boxEl = null;
      hintEl = null;
      statusPillEl = null;
      widenBtn = null;
      narrowBtn = null;
    }

    function cancel() {
      const cb = onCancelCb;
      stop();
      cb?.();
    }

    return {
      isActive: () => active,
      applyPrefs,
      start,
      stop,
      cancel,
    };
  }

  globalThis.MurmurRegionPicker = createPickerController();
})();
