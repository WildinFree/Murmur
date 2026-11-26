// Phase 8 Content Entrypoint: Expressive Selection Listen Badge, Floating Webpage Player, Region Picker & Live Theme Sync.

(() => {
  if (window.__murmurPocLoaded) return;
  window.__murmurPocLoaded = true;

  const isTopFrame = window === window.top;
  const core = globalThis.MurmurUiCore;
  const contentUi = globalThis.MurmurContentUi;
  if (!core || !contentUi) return;

  const CONTENT_HOST_CSS = `
    #murmur-sel-anchor {
      position: fixed;
      z-index: 2147483647;
      display: none;
      align-items: center;
      pointer-events: auto;
    }
    #murmur-sel-anchor.visible {
      display: inline-flex;
    }
    ${isTopFrame ? contentUi.PLAYER_OVERLAY_CSS : ""}
  `;

  const hostEl = document.createElement("div");
  hostEl.id = "murmur-poc-host";
  hostEl.setAttribute("data-murmur-ui", "1");
  const shadow = hostEl.attachShadow({ mode: "open" });

  const shadowRootEl = document.createElement("div");
  shadowRootEl.id = "murmur-shadow-root";
  shadowRootEl.className = "murmur-surface murmur-viewport-layer";
  shadow.appendChild(shadowRootEl);

  contentUi.adoptDesignStyles(shadow, CONTENT_HOST_CSS).catch(() => {});

  // Selection Listen Badge: icon-only random M3 shape at rest, expands to reveal "Listen" on hover/focus.
  const selAnchor = document.createElement("div");
  selAnchor.id = "murmur-sel-anchor";
  selAnchor.setAttribute("role", "toolbar");
  selAnchor.setAttribute("aria-label", "Murmur selection controls");

  const selPlayBtn = document.createElement("button");
  selPlayBtn.id = "murmur-sel-play";
  selPlayBtn.className = "m-btn m-selection-play";
  selPlayBtn.type = "button";
  selPlayBtn.setAttribute("aria-label", "Listen to selected text");

  let selShapeName = core.pickRandomShape(core.EXPRESSIVE_HOVER_SHAPES);
  selPlayBtn.innerHTML = `
    <span class="m-sel-shape-wrap" id="murmur-sel-shape-wrap">
      <span class="m-morph-backdrop" id="murmur-sel-backdrop" data-shape="${selShapeName}">
        ${core.morphShapeSvg(selShapeName)}
      </span>
      <span class="m-glyph-front" id="murmur-sel-icon">${core.iconSvg("play", 15)}</span>
    </span>
    <span class="m-sel-listen-label">Listen</span>
  `;
  selAnchor.appendChild(selPlayBtn);
  shadowRootEl.appendChild(selAnchor);
  document.documentElement.appendChild(hostEl);

  const selBackdrop = selPlayBtn.querySelector("#murmur-sel-backdrop");
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)") || null;
  const selShapeAnim = core.createShapeAnimator(reducedMotion);

  let currentPrefs = {
    palette: "expressive-lilac",
    themeMode: "system",
    highlightEnabled: true,
    autoScroll: true,
    autoDimEnabled: true,
    volume: 1.0,
    playerDock: null,
  };
  let currentState = null;
  let lastSelectedText = "";
  let lastExtractedSegments = [];
  let activeSessionSegments = [];
  let activeSessionId = null;
  let expectingNewSession = false;
  let activeSpokenText = "";
  let selectionTimer = null;

  function safeSendMessage(payload) {
    try {
      return chrome.runtime.sendMessage(payload).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  const floatingPlayer = isTopFrame
    ? contentUi.createFloatingPlayer({
        containerEl: shadowRootEl,
        onCommand: (payload) => safeSendMessage(payload),
        onSaveDock: (dockPatch) => {
          currentPrefs.playerDock = dockPatch;
          safeSendMessage({
            target: "background",
            type: "SET_PREFS",
            prefs: { playerDock: dockPatch },
          });
        },
        onPickRegion: () => safeSendMessage({ target: "background", type: "CMD_START_REGION_PICK" }),
      })
    : null;

  function applyPrefs(prefs) {
    if (prefs && typeof prefs === "object") {
      currentPrefs = { ...currentPrefs, ...prefs };
    }
    contentUi.applyThemeToRoot(shadowRootEl, currentPrefs);
    globalThis.MurmurRegionPicker?.applyPrefs?.(currentPrefs);
    floatingPlayer?.setPrefs?.(currentPrefs);
  }

  applyPrefs(currentPrefs);

  function showSelectionBadge() {
    if (!selAnchor.classList.contains("visible")) {
      selShapeName = core.pickRandomShape(core.EXPRESSIVE_HOVER_SHAPES, selShapeName);
      selBackdrop.innerHTML = core.morphShapeSvg(selShapeName);
      selBackdrop.dataset.shape = selShapeName;
      selAnchor.classList.add("visible");
    }
  }

  function hideSelectionBadge() {
    selAnchor.classList.remove("visible");
  }

  function positionToolbarForBounds(bounds) {
    if (!bounds) return;
    const prevDisplay = selAnchor.style.display;
    if (!selAnchor.classList.contains("visible")) {
      selAnchor.style.visibility = "hidden";
      selAnchor.style.display = "inline-flex";
    }
    const rect = selAnchor.getBoundingClientRect();
    const w = Math.max(46, Math.ceil(rect.width || 46));
    const h = Math.max(40, Math.ceil(rect.height || 40));
    if (!selAnchor.classList.contains("visible")) {
      selAnchor.style.display = prevDisplay;
      selAnchor.style.visibility = "";
    }
    const { left, top } = globalThis.MurmurSelection.computeToolbarCoords(bounds, w, h);
    selAnchor.style.left = `${left}px`;
    selAnchor.style.top = `${top}px`;
  }

  function handleStateUpdate(st) {
    currentState = st;
    if (st?.prefs) {
      applyPrefs(st.prefs);
    }

    if (!st || st.status === "idle" || st.status === "stopped") {
      activeSpokenText = "";
      activeSessionSegments = [];
      activeSessionId = null;
      globalThis.MurmurHighlighter?.clear();
      floatingPlayer?.sync(st);
      if (!lastSelectedText) hideSelectionBadge();
      return;
    }

    if (expectingNewSession && st.sessionId && st.sessionId !== activeSessionId && (st.status === "buffering" || st.status === "playing")) {
      activeSessionId = st.sessionId;
      expectingNewSession = false;
    }

    if (st.sessionId && activeSessionId && st.sessionId !== activeSessionId) {
      activeSessionSegments = [];
      activeSpokenText = "";
      activeSessionId = null;
      globalThis.MurmurHighlighter?.clear();
    }

    if (activeSessionSegments.length > 0 && st.sessionId === activeSessionId) {
      globalThis.MurmurHighlighter?.update(st, activeSessionSegments);
    }

    floatingPlayer?.sync(st);
  }

  function updateToolbarFromSelection() {
    if (globalThis.MurmurRegionPicker?.isActive()) return;
    const detected = globalThis.MurmurSelection.detectReadableSelection();
    if (!detected) {
      lastSelectedText = "";
      lastExtractedSegments = [];
      hideSelectionBadge();
      return;
    }

    lastSelectedText = detected.text;
    lastExtractedSegments = detected.segments;
    showSelectionBadge();
    positionToolbarForBounds(detected.bounds);
  }

  function scheduleSelectionUpdate(delayMs = 15) {
    if (selectionTimer !== null) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      updateToolbarFromSelection();
    }, delayMs);
  }

  // Preserve native selection while hovering/clicking the Listen badge.
  selAnchor.addEventListener("mousedown", (ev) => ev.preventDefault());

  selPlayBtn.addEventListener("pointerenter", () => {
    const cur = selBackdrop.dataset.shape || selShapeName;
    selShapeName = core.pickRandomShape(core.EXPRESSIVE_HOVER_SHAPES, cur);
    selShapeAnim.morphTo(selBackdrop, selShapeName, 220);
  });

  selPlayBtn.addEventListener("click", async () => {
    let text = lastSelectedText;
    let segments = lastExtractedSegments;
    if (!text) {
      const detected = globalThis.MurmurSelection.detectReadableSelection();
      text = detected?.text || "";
      segments = detected?.segments || [];
    }
    if (!text) return;

    // Auto-hide selection badge and clear browser text selection immediately for smoother flow.
    activeSpokenText = text;
    activeSessionSegments = segments;
    activeSessionId = null;
    expectingNewSession = true;
    lastSelectedText = "";
    lastExtractedSegments = [];
    hideSelectionBadge();
    try {
      window.getSelection()?.removeAllRanges();
    } catch {}

    const res = await safeSendMessage({
      target: "background",
      type: "CMD_SPEAK",
      text,
      sourceUrl: location.href,
    });
    if (res?.state) {
      if (res.state.sessionId) activeSessionId = res.state.sessionId;
      handleStateUpdate(res.state);
    }
  });

  document.addEventListener("mouseup", () => scheduleSelectionUpdate(12));
  document.addEventListener("keyup", (ev) => {
    if (ev.key === "Escape" && !globalThis.MurmurRegionPicker?.isActive()) {
      lastSelectedText = "";
      lastExtractedSegments = [];
      hideSelectionBadge();
      return;
    }
    scheduleSelectionUpdate(20);
  });
  document.addEventListener("selectionchange", () => scheduleSelectionUpdate(80));
  document.addEventListener(
    "scroll",
    () => {
      if (!lastSelectedText) return;
      const detected = globalThis.MurmurSelection.detectReadableSelection();
      if (detected) {
        positionToolbarForBounds(detected.bounds);
      }
    },
    { capture: true, passive: true }
  );
  window.addEventListener("resize", () => {
    if (!lastSelectedText) return;
    const detected = globalThis.MurmurSelection.detectReadableSelection();
    if (detected) positionToolbarForBounds(detected.bounds);
  });

  // React to OS light/dark changes when themeMode is "system".
  try {
    const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
    colorSchemeQuery.addEventListener?.("change", () => {
      if (currentPrefs.themeMode === "system") {
        applyPrefs(currentPrefs);
      }
    });
  } catch {}

  async function refreshFromBackground() {
    const prefsRes = await safeSendMessage({ target: "background", type: "GET_PREFS" });
    if (prefsRes?.prefs) applyPrefs(prefsRes.prefs);
    if (isTopFrame) {
      const stateRes = await safeSendMessage({ target: "background", type: "GET_STATE" });
      if (stateRes?.state) handleStateUpdate(stateRes.state);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshFromBackground().catch(() => {});
    }
  });

  try {
    chrome.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes?.murmur_prefs?.newValue) return;
      applyPrefs(changes.murmur_prefs.newValue);
    });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === "PREFS_UPDATE") {
        if (msg.prefs) applyPrefs(msg.prefs);
        if (msg.state) handleStateUpdate(msg.state);
        return false;
      }
      if (msg?.type === "STATE_UPDATE") {
        const st = msg.state;
        if (st?.status === "idle" || st?.status === "stopped") {
          lastSelectedText = "";
          lastExtractedSegments = [];
        }
        handleStateUpdate(st);
        return false;
      }
      if (msg?.type === "CMD_START_REGION_PICK") {
        if (!isTopFrame) return false;
        hideSelectionBadge();
        globalThis.MurmurRegionPicker.applyPrefs?.(currentPrefs);
        globalThis.MurmurRegionPicker.start({
          onConfirm: async (extracted) => {
            activeSpokenText = extracted.rawText;
            activeSessionSegments = extracted.segments;
            activeSessionId = null;
            expectingNewSession = true;
            lastSelectedText = "";
            lastExtractedSegments = [];
            const res = await safeSendMessage({
              target: "background",
              type: "CMD_SPEAK",
              text: extracted.rawText,
              sourceUrl: location.href,
            });
            if (res?.state) {
              if (res.state.sessionId) activeSessionId = res.state.sessionId;
              handleStateUpdate(res.state);
            }
          },
          onCancel: () => {
            if (currentState) handleStateUpdate(currentState);
          },
        });
        sendResponse({ ok: true });
        return false;
      }
      if (msg?.type === "CMD_CANCEL_REGION_PICK") {
        if (isTopFrame) globalThis.MurmurRegionPicker.cancel();
        sendResponse({ ok: true });
        return false;
      }
      if (msg?.type === "GET_HIGHLIGHT_STATE") {
        if (activeSessionSegments.length > 0 || isTopFrame) {
          sendResponse({ ok: true, highlight: globalThis.MurmurHighlighter?.getDebugState() || null });
          return false;
        }
        return false;
      }
      // Internal helper hook for automated Phase 5 DOM offset verification in extension E2E tests.
      if (msg?.type === "RESOLVE_SENTENCE_RANGE" && isTopFrame) {
        const st = currentState;
        const sent = st?.sentences?.[msg.sentenceIndex];
        const range = sent
          ? globalThis.MurmurExtractor.resolveDomRange(activeSessionSegments, sent.origStart, sent.origEnd)
          : null;
        sendResponse({
          ok: Boolean(range),
          rangeText: range ? range.toString() : null,
          origStart: sent?.origStart ?? null,
          origEnd: sent?.origEnd ?? null,
          segmentCount: activeSessionSegments.length,
        });
        return false;
      }
    });
  } catch {}

  refreshFromBackground().catch(() => {});

  window.addEventListener("pagehide", () => {
    globalThis.MurmurHighlighter?.clear();
  });
})();
