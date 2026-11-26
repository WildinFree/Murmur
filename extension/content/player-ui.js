// Phase 8 Shared Design Loader & Expressive Floating Webpage Player (Edge Snap, Hold Fan, 3s Idle Dim).

(() => {
  if (globalThis.MurmurContentUi) return;

  let sheetsPromise = null;
  let fontsLoaded = false;

  async function ensureBundledFonts() {
    if (fontsLoaded || typeof FontFace === "undefined") return;
    fontsLoaded = true;
    const defs = [
      { family: "Google Sans Flex", path: "assets/fonts/google-sans-flex.woff2", weight: "100 900" },
      { family: "Plus Jakarta Sans", path: "assets/fonts/plus-jakarta-sans.woff2", weight: "400 700" },
      { family: "Noto Sans Devanagari", path: "assets/fonts/noto-sans-devanagari.woff2", weight: "400 700" },
    ];
    for (const d of defs) {
      try {
        const url = chrome.runtime.getURL(d.path);
        const face = new FontFace(d.family, `url("${url}")`, { weight: d.weight, style: "normal", display: "swap" });
        await face.load();
        document.fonts.add(face);
      } catch {}
    }
  }

  async function loadDesignCssTexts() {
    const [tokUrl, compUrl] = [
      chrome.runtime.getURL("design/tokens.css"),
      chrome.runtime.getURL("design/components.css"),
    ];
    const [tokRaw, compRaw] = await Promise.all([
      fetch(tokUrl).then((r) => r.text()),
      fetch(compUrl).then((r) => r.text()),
    ]);
    // Strip relative @font-face blocks inside adopted shadow sheets cleanly (FontFace API injects globally per doc).
    const tokClean = tokRaw.replace(/@font-face\s*\{[\s\S]*?\}/g, "");
    return [tokClean, compRaw];
  }

  async function adoptDesignStyles(shadowRoot, extraCssText = "") {
    ensureBundledFonts().catch(() => {});
    if (!sheetsPromise) {
      sheetsPromise = loadDesignCssTexts().catch(() => ["", ""]);
    }
    const [tokCss, compCss] = await sheetsPromise;
    const canAdopt =
      Array.isArray(shadowRoot.adoptedStyleSheets) &&
      typeof CSSStyleSheet !== "undefined" &&
      typeof CSSStyleSheet.prototype.replaceSync === "function";

    if (canAdopt) {
      const sheets = [];
      for (const txt of [tokCss, compCss, extraCssText]) {
        if (!txt) continue;
        const s = new CSSStyleSheet();
        s.replaceSync(txt);
        sheets.push(s);
      }
      shadowRoot.adoptedStyleSheets = sheets;
      return;
    }

    const fallbackStyle = document.createElement("style");
    fallbackStyle.textContent = `${tokCss}\n${compCss}\n${extraCssText}`;
    shadowRoot.prepend(fallbackStyle);
  }

  function resolveEffectiveTheme(themeMode) {
    if (themeMode === "light" || themeMode === "dark") return themeMode;
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
  }

  function applyThemeToRoot(rootEl, prefs) {
    if (!rootEl) return;
    const pal = prefs?.palette || "expressive-lilac";
    const mode = resolveEffectiveTheme(prefs?.themeMode || "system");
    rootEl.setAttribute("data-murmur-root", "");
    rootEl.setAttribute("data-palette", pal);
    rootEl.setAttribute("data-theme", mode);
    try {
      const cs = getComputedStyle(rootEl);
      const sentBg = cs.getPropertyValue("--murmur-highlight-sentence-bg")?.trim();
      const wordBg = cs.getPropertyValue("--murmur-highlight-word-bg")?.trim();
      if (sentBg && wordBg) {
        globalThis.MurmurHighlighter?.setThemeColors({ sentBg, wordBg });
      }
    } catch {}
  }

  const PLAYER_OVERLAY_CSS = `
    .murmur-viewport-layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
    }
    .murmur-viewport-layer > * {
      pointer-events: auto;
    }
    #murmur-fp-wrap {
      position: fixed;
      margin: 0;
      z-index: 2147483647;
      transition: opacity 280ms ease;
    }
    #murmur-fp-wrap.dragging {
      cursor: grabbing;
    }
    #murmur-wall-left, #murmur-wall-right {
      position: fixed;
      top: 50%;
      height: 152px;
      margin-top: -76px;
      z-index: 2147483646;
      pointer-events: none;
    }
    #murmur-wall-dock {
      position: fixed;
      z-index: 2147483647;
      transition: opacity 280ms ease, transform 280ms var(--md-sys-motion-spring-bounce);
    }
    #murmur-wall-dock.dimmed {
      opacity: 0.44;
    }
    #murmur-wall-dock.dimmed:hover,
    #murmur-wall-dock.dimmed:focus-within {
      opacity: 1;
    }
    #murmur-hold-fan {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
    }
    #murmur-hold-fan .m-hold-chip {
      position: fixed;
    }
  `;

  function createFloatingPlayer({ containerEl, onCommand, onSaveDock, onPickRegion }) {
    const core = globalThis.MurmurUiCore;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const shapeAnim = core.createShapeAnimator(reducedMotion);

    const wallLeft = document.createElement("div");
    wallLeft.className = "m-wall-zone left";
    wallLeft.id = "murmur-wall-left";
    wallLeft.textContent = "Dock";

    const wallRight = document.createElement("div");
    wallRight.className = "m-wall-zone right";
    wallRight.id = "murmur-wall-right";
    wallRight.textContent = "Dock";

    const wrap = document.createElement("div");
    wrap.className = "m-floating-wrap";
    wrap.id = "murmur-fp-wrap";
    wrap.hidden = true;

    const speedPop = document.createElement("div");
    speedPop.className = "m-speed-grid-popover";
    speedPop.id = "murmur-fp-speed-pop";
    speedPop.hidden = true;
    speedPop.setAttribute("role", "menu");
    speedPop.setAttribute("aria-label", "Inline playback speed grid");

    const bar = document.createElement("div");
    bar.className = "murmur-surface m-player-bar";
    bar.id = "murmur-fp-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Murmur floating audio player");
    bar.innerHTML = `
      <div class="m-player-top-row">
        <div class="m-drag-grip" aria-hidden="true" title="Drag toward side wall to minimize">
          <span></span><span></span><span></span><span></span><span></span><span></span>
        </div>
        <div class="m-wavy-slider" id="murmur-fp-slider" role="slider" tabindex="0" aria-label="Sentence progress" aria-valuemin="1" aria-valuemax="1" aria-valuenow="1"></div>
        <span class="m-player-meta" id="murmur-fp-meta">1/1</span>
        <button class="m-btn m-speed-pill" id="murmur-fp-speed-btn" type="button" aria-expanded="false" aria-label="Playback speed grid">1.0x</button>
      </div>
      <div class="m-player-bottom-row">
        <div class="m-nav-cluster">
          <button class="m-btn m-nav-tile" id="murmur-fp-prev" type="button" aria-label="Previous sentence"></button>
          <button class="m-btn m-play-morph" id="murmur-fp-play" type="button" data-playing="false" aria-label="Pause or play">
            <span class="m-morph-backdrop" id="murmur-fp-cookie" data-shape="cookie9"></span>
            <span class="m-glyph-front" id="murmur-fp-play-icon"></span>
          </button>
          <button class="m-btn m-nav-tile" id="murmur-fp-next" type="button" aria-label="Next sentence"></button>
        </div>
        <div class="m-vol-cluster" id="murmur-vol-cluster">
          <button class="m-btn m-vol-btn" id="murmur-fp-mute" type="button" data-muted="false" aria-label="Mute volume"></button>
          <div class="m-vol-track" id="murmur-fp-vol" role="slider" tabindex="0" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
            <div class="m-vol-rail">
              <div class="m-vol-fill" id="murmur-fp-vol-fill" style="width:100%">
                <span class="m-vol-thumb"></span>
              </div>
            </div>
          </div>
        </div>
        <div class="m-utility-cluster">
          <button class="m-btn m-nav-tile" id="murmur-fp-region" type="button" aria-label="Pick region"></button>
          <button class="m-btn m-nav-tile m-stop-btn" id="murmur-fp-stop" type="button" aria-label="Stop playback"></button>
        </div>
      </div>
    `;
    wrap.append(speedPop, bar);

    const dock = document.createElement("div");
    dock.className = "m-wall-dock";
    dock.id = "murmur-wall-dock";
    dock.hidden = true;
    dock.setAttribute("data-dock", "right");
    dock.setAttribute("role", "region");
    dock.setAttribute("aria-label", "Minimized gesture player");
    dock.innerHTML = `
      <div class="m-dock-hero">
        <svg class="m-orb-ring" id="murmur-orb-ring" viewBox="0 0 58 58" aria-hidden="true"></svg>
        <button class="m-btn m-dock-play-btn" id="murmur-dock-play" type="button" data-playing="false" aria-label="Play or pause; hold 420ms for Prev, Forward, Stop">
          <span class="m-morph-backdrop" id="murmur-dock-cookie" data-shape="clover4"></span>
          <span class="m-glyph-front" id="murmur-dock-icon"></span>
        </button>
      </div>
    `;

    const fanEl = document.createElement("div");
    fanEl.className = "m-hold-fan";
    fanEl.id = "murmur-hold-fan";
    fanEl.hidden = true;
    fanEl.setAttribute("aria-hidden", "true");
    fanEl.innerHTML = `
      <button class="m-btn m-hold-chip" id="murmur-fan-prev" data-action="prev" type="button" tabindex="-1"></button>
      <button class="m-btn m-hold-chip" id="murmur-fan-next" data-action="next" type="button" tabindex="-1"></button>
      <button class="m-btn m-hold-chip stop-chip" id="murmur-fan-stop" data-action="stop" type="button" tabindex="-1"></button>
    `;

    containerEl.append(wallLeft, wallRight, wrap, dock, fanEl);

    const fpCookie = bar.querySelector("#murmur-fp-cookie");
    const fpPlayBtn = bar.querySelector("#murmur-fp-play");
    const fpPlayIcon = bar.querySelector("#murmur-fp-play-icon");
    const fpSlider = bar.querySelector("#murmur-fp-slider");
    const fpMeta = bar.querySelector("#murmur-fp-meta");
    const fpSpeedBtn = bar.querySelector("#murmur-fp-speed-btn");
    const fpPrevBtn = bar.querySelector("#murmur-fp-prev");
    const fpNextBtn = bar.querySelector("#murmur-fp-next");
    const fpMuteBtn = bar.querySelector("#murmur-fp-mute");
    const fpVolTrack = bar.querySelector("#murmur-fp-vol");
    const fpVolFill = bar.querySelector("#murmur-fp-vol-fill");
    const fpRegionBtn = bar.querySelector("#murmur-fp-region");
    const fpStopBtn = bar.querySelector("#murmur-fp-stop");

    const orbRing = dock.querySelector("#murmur-orb-ring");
    const dockPlayBtn = dock.querySelector("#murmur-dock-play");
    const dockCookie = dock.querySelector("#murmur-dock-cookie");
    const dockIcon = dock.querySelector("#murmur-dock-icon");
    const fanChips = [
      fanEl.querySelector("#murmur-fan-prev"),
      fanEl.querySelector("#murmur-fan-next"),
      fanEl.querySelector("#murmur-fan-stop"),
    ];

    fpPrevBtn.innerHTML = core.iconSvg("prev", 17);
    fpNextBtn.innerHTML = core.iconSvg("next", 17);
    fpMuteBtn.innerHTML = core.iconSvg("preview", 14);
    fpMuteBtn.dataset.iconState = "on";
    fpRegionBtn.innerHTML = core.iconSvg("region", 16);
    fpStopBtn.innerHTML = core.iconSvg("stop", 15);
    fpCookie.innerHTML = core.morphShapeSvg("cookie9");
    dockCookie.innerHTML = core.morphShapeSvg("clover4");
    fanChips[0].innerHTML = core.iconSvg("prev", 14);
    fanChips[1].innerHTML = core.iconSvg("next", 14);
    fanChips[2].innerHTML = core.iconSvg("stop", 13);

    const uiState = {
      visible: false,
      activeStatus: "idle",
      playing: false,
      buffering: false,
      sentenceIdx: 0,
      totalSentences: 1,
      speed: 1.0,
      volume: 1.0,
      lastNonZeroVolume: 1.0,
      autoDimEnabled: true,
      speedOpen: false,
      playShape: "cookie9",
      dockShape: "clover4",
      minimized: false,
      dockSide: "right",
      yFrac: 0.72,
      x: null,
      y: null,
      dimmed: false,
      dragging: false,
      fanOpen: false,
      wavePhase: 0,
      waveAmp: 0,
      rafId: null,
      lastFrameTs: 0,
      idleTimer: null,
    };

    function formatSpeed(sp) {
      const n = Number(sp) || 1;
      return Number.isInteger(n) ? `${n}.0x` : `${n}x`;
    }

    function syncVolumeUi() {
      const vol = Math.max(0, Math.min(1, Number(uiState.volume) || 0));
      const pct = Math.round(vol * 100);
      const muted = vol <= 0.005;
      const iconState = muted ? "off" : "on";
      if (fpMuteBtn.dataset.iconState !== iconState) {
        fpMuteBtn.dataset.iconState = iconState;
        fpMuteBtn.innerHTML = core.iconSvg(muted ? "volumeOff" : "preview", 14);
      }
      fpMuteBtn.setAttribute("data-muted", String(muted));
      fpMuteBtn.setAttribute("aria-label", muted ? "Unmute volume" : "Mute volume");
      fpVolTrack.setAttribute("aria-valuenow", String(pct));
      fpVolFill.style.width = `${pct}%`;
    }

    function isAnyHoverOrFocus() {
      try {
        if (wrap.matches(":hover") || wrap.matches(":focus-within")) return true;
        if (dock.matches(":hover") || dock.matches(":focus-within")) return true;
      } catch {}
      return false;
    }

    function resetIdleDimTimer() {
      clearTimeout(uiState.idleTimer);
      uiState.dimmed = false;
      wrap.classList.remove("dimmed");
      dock.classList.remove("dimmed");
      if (!uiState.autoDimEnabled || !uiState.visible || uiState.speedOpen || uiState.dragging || uiState.fanOpen) return;
      uiState.idleTimer = setTimeout(() => {
        if (!uiState.autoDimEnabled || !uiState.visible || uiState.speedOpen || uiState.dragging || uiState.fanOpen || isAnyHoverOrFocus()) {
          return;
        }
        uiState.dimmed = true;
        wrap.classList.add("dimmed");
        dock.classList.add("dimmed");
      }, 3000);
    }

    function clampAndPositionFloating() {
      const vw = Math.max(320, window.innerWidth || 1024);
      const vh = Math.max(240, window.innerHeight || 768);
      if (!uiState.minimized) {
        const bw = bar.offsetWidth || 356;
        const bh = bar.offsetHeight || 106;
        const defaultX = Math.max(16, vw - bw - 22);
        const defaultY = Math.max(16, vh - bh - 22);
        const rawX = uiState.x == null ? defaultX : uiState.x;
        const rawY = uiState.y == null ? defaultY : uiState.y;
        const x = Math.max(10, Math.min(vw - bw - 10, rawX));
        const y = Math.max(10, Math.min(vh - bh - 10, rawY));
        uiState.x = x;
        uiState.y = y;
        wrap.style.left = `${Math.round(x)}px`;
        wrap.style.top = `${Math.round(y)}px`;
        wrap.style.alignItems = x + bw / 2 > vw * 0.5 ? "flex-end" : "flex-start";
      } else {
        const dockH = 68;
        const topPx = Math.max(dockH / 2 + 12, Math.min(vh - dockH / 2 - 12, vh * uiState.yFrac));
        dock.style.top = `${Math.round(topPx)}px`;
        dock.setAttribute("data-dock", uiState.dockSide);
        if (uiState.dockSide === "left") {
          dock.style.left = "0px";
          dock.style.right = "auto";
        } else {
          dock.style.right = "0px";
          dock.style.left = "auto";
        }
        dock.style.transform = "translate(0px, -50%) scaleX(1) scaleY(1)";
      }
    }

    function syncSpeedButtonsState() {
      const curSp = Number(uiState.speed) || 1;
      fpSpeedBtn.textContent = formatSpeed(curSp);
      fpSpeedBtn.setAttribute("aria-expanded", String(uiState.speedOpen));
      speedPop.hidden = !uiState.speedOpen;
      if (speedPop.childElementCount === 0) {
        for (const sp of core.SPEED_OPTIONS) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "m-btn m-speed-grid-btn";
          btn.dataset.speed = String(sp);
          btn.textContent = formatSpeed(sp);
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            uiState.speedOpen = false;
            syncSpeedButtonsState();
            resetIdleDimTimer();
            onCommand({ target: "background", type: "SET_SPEED", speed: sp });
          });
          speedPop.appendChild(btn);
        }
      }
      for (const btn of speedPop.querySelectorAll("[data-speed]")) {
        btn.setAttribute("aria-pressed", String(Math.abs(Number(btn.dataset.speed) - curSp) < 0.02));
      }
    }

    function renderWaves() {
      const total = Math.max(1, uiState.totalSentences);
      const ratio = (uiState.sentenceIdx + 1) / total;
      fpSlider.setAttribute("aria-valuemax", String(total));
      fpSlider.setAttribute("aria-valuenow", String(uiState.sentenceIdx + 1));
      core.updateWavySliderEl(fpSlider, 184, 22, 3.2, ratio, uiState.wavePhase, uiState.waveAmp);
      core.updateOrbRingEl(orbRing, ratio, uiState.wavePhase, uiState.waveAmp);
    }

    function animationTick(now) {
      uiState.rafId = null;
      if (!uiState.visible) return;
      const dt = uiState.lastFrameTs ? Math.min(0.05, (now - uiState.lastFrameTs) / 1000) : 0.016;
      uiState.lastFrameTs = now;

      const morphActive = shapeAnim.step(now);

      const isActiveSpeech = uiState.playing || uiState.buffering;
      const targetAmp = reducedMotion.matches ? 0 : (isActiveSpeech ? 3.0 : 0);
      const ampDiff = targetAmp - uiState.waveAmp;
      const settlingAmp = Math.abs(ampDiff) > 0.02;
      uiState.waveAmp = settlingAmp ? uiState.waveAmp + ampDiff * Math.min(1, dt * 10) : targetAmp;

      if (isActiveSpeech && !reducedMotion.matches) {
        uiState.wavePhase += dt * 3.8;
        renderWaves();
      } else if (settlingAmp) {
        renderWaves();
      }

      if (isActiveSpeech || settlingAmp || morphActive) {
        uiState.rafId = requestAnimationFrame(animationTick);
      } else {
        uiState.lastFrameTs = 0;
      }
    }

    function ensureAnimationRunning() {
      if (uiState.rafId !== null || !uiState.visible) return;
      uiState.lastFrameTs = performance.now();
      uiState.rafId = requestAnimationFrame(animationTick);
    }

    function triggerMorph(targetEl, shapeName, durationMs = 240) {
      if (shapeAnim.morphTo(targetEl, shapeName, durationMs)) {
        ensureAnimationRunning();
      }
    }

    function stopAnimationLoop() {
      if (uiState.rafId !== null) {
        cancelAnimationFrame(uiState.rafId);
        uiState.rafId = null;
      }
      uiState.lastFrameTs = 0;
    }

    function persistDockPrefs() {
      onSaveDock?.({
        minimized: uiState.minimized,
        dockSide: uiState.dockSide,
        yFrac: uiState.yFrac,
        x: uiState.x,
        y: uiState.y,
      });
    }

    function setPrefs(prefs) {
      if (!prefs || typeof prefs !== "object") return;
      if (prefs.autoDimEnabled !== undefined) {
        const nextAutoDim = prefs.autoDimEnabled !== false;
        const changed = nextAutoDim !== uiState.autoDimEnabled;
        uiState.autoDimEnabled = nextAutoDim;
        if (!nextAutoDim || changed) {
          resetIdleDimTimer();
        }
      }
      if (prefs.volume != null && Number.isFinite(Number(prefs.volume))) {
        const nextVol = Math.max(0, Math.min(1, Number(prefs.volume)));
        uiState.volume = nextVol;
        if (nextVol > 0.005) uiState.lastNonZeroVolume = nextVol;
        syncVolumeUi();
      }
      if (prefs.playerDock && !uiState.dragging) {
        const d = prefs.playerDock;
        uiState.minimized = Boolean(d.minimized);
        uiState.dockSide = d.dockSide === "left" ? "left" : "right";
        if (typeof d.yFrac === "number") uiState.yFrac = d.yFrac;
        if (d.x != null) uiState.x = d.x;
        if (d.y != null) uiState.y = d.y;
        if (uiState.visible) {
          wrap.hidden = uiState.minimized;
          dock.hidden = !uiState.minimized;
          clampAndPositionFloating();
        }
      }
    }

    function isSamePageOrChildFrame(st) {
      if (!st.sourceUrl || st.sourceTabId == null) return true;
      const curBase = location.href.split("#")[0];
      const srcBase = String(st.sourceUrl).split("#")[0];
      if (srcBase === curBase) return true;
      if (st.sourceFrameId != null && st.sourceFrameId !== 0) {
        try {
          return new URL(st.sourceUrl).origin === location.origin;
        } catch {}
      }
      return false;
    }

    function sync(sessionState) {
      const st = sessionState || {};
      const status = st.status || "idle";
      const shouldShow =
        isSamePageOrChildFrame(st) &&
        (status === "buffering" || status === "playing" || (status === "paused" && st.sentences?.length > 0)) &&
        !st.isPreview;

      if (st.prefs) {
        setPrefs(st.prefs);
      }

      const wasVisible = uiState.visible;
      const wasPlaying = uiState.playing || uiState.buffering;
      uiState.visible = shouldShow;
      uiState.activeStatus = status;
      uiState.playing = status === "playing";
      uiState.buffering = status === "buffering";
      uiState.totalSentences = Math.max(1, st.sentences?.length || 1);
      uiState.sentenceIdx = Math.max(0, Math.min(uiState.totalSentences - 1, st.currentSentenceIndex || 0));
      uiState.speed = Number(st.speed ?? st.prefs?.speed ?? 1.0);

      if (!shouldShow) {
        closeFan?.();
        dockDown = false;
        dockMode = "idle";
        clearTimeout(holdTimer);
        wrap.hidden = true;
        dock.hidden = true;
        uiState.speedOpen = false;
        stopAnimationLoop();
        clearTimeout(uiState.idleTimer);
        return;
      }

      if (!uiState.minimized && uiState.fanOpen) {
        closeFan?.();
        dockDown = false;
        dockMode = "idle";
        clearTimeout(holdTimer);
      }

      const nowActive = uiState.playing || uiState.buffering;
      if (nowActive && !wasPlaying) {
        uiState.playShape = core.pickRandomShape(core.EXPRESSIVE_PLAY_SHAPES, uiState.playShape);
        uiState.dockShape = core.pickRandomShape(core.EXPRESSIVE_PLAY_SHAPES, uiState.dockShape);
      }

      wrap.hidden = uiState.minimized;
      dock.hidden = !uiState.minimized;
      clampAndPositionFloating();

      const counterText = `${uiState.sentenceIdx + 1}/${uiState.totalSentences}`;
      fpMeta.textContent = uiState.buffering ? `${counterText}…` : counterText;

      const iconName = nowActive ? "pause" : "play";
      if (fpPlayBtn.dataset.iconName !== iconName) {
        fpPlayBtn.dataset.iconName = iconName;
        fpPlayIcon.innerHTML = core.iconSvg(iconName, 18);
        dockIcon.innerHTML = core.iconSvg(iconName, 16);
      }
      fpPlayBtn.setAttribute("data-playing", String(nowActive));
      dockPlayBtn.setAttribute("data-playing", String(nowActive));
      fpPlayBtn.setAttribute("aria-label", nowActive ? "Pause playback" : "Resume playback");
      dockPlayBtn.setAttribute("aria-label", nowActive ? "Pause playback; hold 420ms for Prev, Forward, Stop" : "Resume; hold 420ms for Prev, Forward, Stop");

      triggerMorph(fpCookie, nowActive ? uiState.playShape : "circle", 260);
      triggerMorph(dockCookie, nowActive ? uiState.dockShape : "circle", 260);
      fpCookie.classList.toggle("m-is-spinning", nowActive);
      dockCookie.classList.toggle("m-is-spinning", nowActive);

      syncSpeedButtonsState();
      syncVolumeUi();
      renderWaves();
      ensureAnimationRunning();
      if (!wasVisible) resetIdleDimTimer();
    }

    // Wire floating player actions
    for (const hostNode of [wrap, dock]) {
      hostNode.addEventListener("pointerenter", resetIdleDimTimer);
      hostNode.addEventListener("pointerleave", resetIdleDimTimer);
      hostNode.addEventListener("focusin", resetIdleDimTimer);
      hostNode.addEventListener("focusout", resetIdleDimTimer);
      hostNode.addEventListener("mousedown", (ev) => {
        if (ev.target.closest("button") || ev.target.closest(".m-vol-track") || ev.target.closest(".m-wavy-slider")) {
          ev.preventDefault();
        }
      });
    }

    const handlePlayToggle = () => {
      resetIdleDimTimer();
      const cmd = uiState.playing || uiState.buffering ? "CMD_PAUSE" : "CMD_RESUME";
      onCommand({ target: "background", type: cmd });
    };
    fpPlayBtn.addEventListener("click", handlePlayToggle);
    fpPrevBtn.addEventListener("click", () => { resetIdleDimTimer(); onCommand({ target: "background", type: "CMD_PREV" }); });
    fpNextBtn.addEventListener("click", () => { resetIdleDimTimer(); onCommand({ target: "background", type: "CMD_NEXT" }); });
    fpStopBtn.addEventListener("click", () => onCommand({ target: "background", type: "CMD_STOP" }));
    fpRegionBtn.addEventListener("click", () => { resetIdleDimTimer(); onPickRegion?.(); });
    fpSpeedBtn.addEventListener("click", () => {
      uiState.speedOpen = !uiState.speedOpen;
      syncSpeedButtonsState();
      resetIdleDimTimer();
    });

    // Close inline speed popover on outside click or Escape
    document.addEventListener("pointerdown", (ev) => {
      if (!uiState.speedOpen) return;
      const path = ev.composedPath ? ev.composedPath() : [];
      if (path.includes(speedPop) || path.includes(fpSpeedBtn)) return;
      uiState.speedOpen = false;
      syncSpeedButtonsState();
      resetIdleDimTimer();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && uiState.speedOpen) {
        uiState.speedOpen = false;
        syncSpeedButtonsState();
        resetIdleDimTimer();
      }
    });

    // Inline M3 Volume control (Mute button + live WebAudio GainNode slider)
    let volSendTimer = null;
    const commitVolume = (nextVol, immediate = false) => {
      const clamped = Math.max(0, Math.min(1, Number(nextVol) || 0));
      uiState.volume = clamped;
      if (clamped > 0.005) uiState.lastNonZeroVolume = clamped;
      syncVolumeUi();
      resetIdleDimTimer();
      if (immediate) {
        clearTimeout(volSendTimer);
        volSendTimer = null;
        onCommand({ target: "background", type: "CMD_SET_VOLUME", volume: clamped });
      } else if (!volSendTimer) {
        volSendTimer = setTimeout(() => {
          volSendTimer = null;
          onCommand({ target: "background", type: "CMD_SET_VOLUME", volume: uiState.volume });
        }, 45);
      }
    };

    fpMuteBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const targetVol = uiState.volume > 0.005 ? 0 : Math.max(0.2, uiState.lastNonZeroVolume || 1.0);
      commitVolume(targetVol, true);
    });

    let volDragging = false;
    const calcVolFromX = (clientX) => {
      const rect = fpVolTrack.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    };
    fpVolTrack.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      volDragging = true;
      try { fpVolTrack.setPointerCapture(ev.pointerId); } catch {}
      commitVolume(calcVolFromX(ev.clientX), false);
    });
    fpVolTrack.addEventListener("pointermove", (ev) => {
      if (!volDragging) return;
      commitVolume(calcVolFromX(ev.clientX), false);
    });
    const endVolDrag = (ev) => {
      if (!volDragging) return;
      volDragging = false;
      if (fpVolTrack.hasPointerCapture?.(ev.pointerId)) fpVolTrack.releasePointerCapture(ev.pointerId);
      commitVolume(calcVolFromX(ev.clientX), true);
    };
    fpVolTrack.addEventListener("pointerup", endVolDrag);
    fpVolTrack.addEventListener("pointercancel", endVolDrag);
    fpVolTrack.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight" && ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      ev.preventDefault();
      const delta = ev.key === "ArrowRight" || ev.key === "ArrowUp" ? 0.05 : -0.05;
      commitVolume(uiState.volume + delta, true);
    });

    // Wavy progress seek scrubber (pointer + keyboard ArrowLeft/ArrowRight)
    fpSlider.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      resetIdleDimTimer();
      const rect = fpSlider.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const idx = Math.max(0, Math.min(uiState.totalSentences - 1, Math.round(frac * (uiState.totalSentences - 1))));
      onCommand({ target: "background", type: "CMD_SEEK", index: idx });
    });
    fpSlider.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      resetIdleDimTimer();
      onCommand({ target: "background", type: ev.key === "ArrowRight" ? "CMD_NEXT" : "CMD_PREV" });
    });

    // Bar drag -> Edge snap auto-minimize
    let barDrag = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;
    let pendingDock = null;

    bar.addEventListener("pointerdown", (ev) => {
      if (ev.target.closest("button") || ev.target.closest(".m-wavy-slider") || ev.target.closest(".m-vol-cluster")) return;
      barDrag = true;
      uiState.dragging = true;
      pendingDock = null;
      startX = ev.clientX;
      startY = ev.clientY;
      origX = uiState.x ?? 20;
      origY = uiState.y ?? 20;
      wrap.classList.add("dragging");
      bar.classList.add("dragging");
      resetIdleDimTimer();
      try { bar.setPointerCapture(ev.pointerId); } catch {}
    });

    bar.addEventListener("pointermove", (ev) => {
      if (!barDrag) return;
      const vw = window.innerWidth || 1024;
      const vh = window.innerHeight || 768;
      const bw = bar.offsetWidth || 356;
      const bh = bar.offsetHeight || 106;
      const nx = Math.max(-16, Math.min(vw - bw + 16, origX + (ev.clientX - startX)));
      const ny = Math.max(10, Math.min(vh - bh - 10, origY + (ev.clientY - startY)));
      uiState.x = nx;
      uiState.y = ny;
      wrap.style.left = `${Math.round(nx)}px`;
      wrap.style.top = `${Math.round(ny)}px`;

      const SNAP_PX = 42;
      pendingDock = nx <= SNAP_PX ? "left" : (vw - (nx + bw) <= SNAP_PX ? "right" : null);
      wallLeft.classList.toggle("active", pendingDock === "left");
      wallRight.classList.toggle("active", pendingDock === "right");
      bar.classList.toggle("near-wall", Boolean(pendingDock));
    });

    const endBarDrag = (ev) => {
      if (!barDrag) return;
      barDrag = false;
      uiState.dragging = false;
      wrap.classList.remove("dragging");
      bar.classList.remove("dragging", "near-wall");
      wallLeft.classList.remove("active");
      wallRight.classList.remove("active");
      if (bar.hasPointerCapture?.(ev.pointerId)) bar.releasePointerCapture(ev.pointerId);

      if (pendingDock) {
        const vh = Math.max(240, window.innerHeight || 768);
        const bh = bar.offsetHeight || 106;
        uiState.minimized = true;
        uiState.dockSide = pendingDock;
        uiState.yFrac = Math.max(0.18, Math.min(0.84, (uiState.y + bh / 2) / vh));
        uiState.dockShape = core.pickRandomShape(core.EXPRESSIVE_PLAY_SHAPES, uiState.dockShape);
        wrap.hidden = true;
        dock.hidden = false;
        clampAndPositionFloating();
        triggerMorph(dockCookie, uiState.playing || uiState.buffering ? uiState.dockShape : "circle", 240);
      } else {
        clampAndPositionFloating();
      }
      persistDockPrefs();
      resetIdleDimTimer();
    };
    bar.addEventListener("pointerup", endBarDrag);
    bar.addEventListener("pointercancel", endBarDrag);

    // Dock Orb gestures: Tap (<420ms) = Play/Pause | Stationary Hold (>=420ms) = 3-pill Radial Menu | Drag Inward = Minimal Stretch -> Expand
    let dockDown = false;
    let dockMode = "idle";
    let holdTimer = null;
    let activePointerId = null;
    let dStartX = 0;
    let dStartY = 0;
    let curPull = 0;
    let activeFanAction = null;
    const HOLD_MS = 420;
    const UNSTICK_PX = 78;

    function openFan() {
      dockMode = "fan";
      uiState.fanOpen = true;
      activeFanAction = null;
      const r = dock.getBoundingClientRect();
      const anchorX = uiState.dockSide === "left" ? r.right - 22 : r.left + 22;
      const anchorY = r.top + r.height / 2;
      const dir = uiState.dockSide === "left" ? 1 : -1;
      const angles = [-48, 0, 48];
      const radius = 74;
      fanEl.hidden = false;
      for (let i = 0; i < fanChips.length; i++) {
        const rad = (angles[i] * Math.PI) / 180;
        fanChips[i].style.left = `${(anchorX + dir * radius * Math.cos(rad)).toFixed(1)}px`;
        fanChips[i].style.top = `${(anchorY + radius * Math.sin(rad)).toFixed(1)}px`;
        fanChips[i].classList.remove("active");
      }
      requestAnimationFrame(() => fanEl.classList.add("open"));
      resetIdleDimTimer();
    }

    function closeFan() {
      uiState.fanOpen = false;
      fanEl.classList.remove("open");
      for (const c of fanChips) c.classList.remove("active");
      fanEl.hidden = true;
      activeFanAction = null;
    }

    function runFanAction(act) {
      closeFan();
      if (act === "prev") onCommand({ target: "background", type: "CMD_PREV" });
      else if (act === "next") onCommand({ target: "background", type: "CMD_NEXT" });
      else if (act === "stop") onCommand({ target: "background", type: "CMD_STOP" });
    }

    for (const chip of fanChips) {
      chip.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
      });
      chip.addEventListener("click", (ev) => {
        ev.stopPropagation();
        dockDown = false;
        dockMode = "idle";
        clearTimeout(holdTimer);
        runFanAction(chip.dataset.action);
      });
    }

    const cancelStuckFan = () => {
      clearTimeout(holdTimer);
      dockDown = false;
      uiState.dragging = false;
      dock.classList.remove("stretching");
      if (activePointerId != null && dock.hasPointerCapture?.(activePointerId)) {
        try { dock.releasePointerCapture(activePointerId); } catch {}
      }
      activePointerId = null;
      if (uiState.fanOpen) closeFan();
      dockMode = "idle";
      if (uiState.minimized) {
        dock.style.transform = "translate(0px, -50%) scaleX(1) scaleY(1)";
      }
    };

    dock.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      dockDown = true;
      dockMode = "pending";
      activePointerId = ev.pointerId;
      curPull = 0;
      dStartX = ev.clientX;
      dStartY = ev.clientY;
      resetIdleDimTimer();
      try { dock.setPointerCapture(ev.pointerId); } catch {}
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        if (dockDown && dockMode === "pending") {
          openFan();
        }
      }, HOLD_MS);
    });

    dock.addEventListener("pointermove", (ev) => {
      if (!dockDown) return;
      const dx = ev.clientX - dStartX;
      const dy = ev.clientY - dStartY;
      const dist = Math.hypot(dx, dy);

      if (dockMode === "pending") {
        if (dist < 8) return;
        clearTimeout(holdTimer);
        dockMode = "stretch";
        uiState.dragging = true;
        dock.classList.add("stretching");
      }

      if (dockMode === "stretch") {
        const dir = uiState.dockSide === "left" ? 1 : -1;
        const outward = Math.max(0, dx * dir);
        curPull = outward;
        const t = Math.min(1, outward / UNSTICK_PX);
        const stretchX = 1 + t * 0.06;
        const squashY = 1 - t * 0.025;
        const peelShift = dir * Math.min(8, outward * 0.09);
        const tiltY = Math.max(-5, Math.min(5, dy * 0.08));
        dock.style.transform = `translate(${peelShift.toFixed(1)}px, calc(-50% + ${tiltY.toFixed(1)}px)) scaleX(${stretchX.toFixed(3)}) scaleY(${squashY.toFixed(3)})`;
      } else if (dockMode === "fan") {
        activeFanAction = null;
        let best = 42;
        for (const chip of fanChips) {
          const r = chip.getBoundingClientRect();
          const d = Math.hypot(ev.clientX - (r.left + r.width / 2), ev.clientY - (r.top + r.height / 2));
          if (d <= best) {
            best = d;
            activeFanAction = chip.dataset.action;
          }
        }
        for (const chip of fanChips) {
          chip.classList.toggle("active", chip.dataset.action === activeFanAction);
        }
      }
    });

    const endDockGesture = (ev) => {
      if (!dockDown) {
        if (uiState.fanOpen && !(ev?.target?.closest?.(".m-hold-chip"))) {
          closeFan();
          dockMode = "idle";
        }
        return;
      }
      if (activePointerId != null && ev?.pointerId != null && ev.pointerId !== activePointerId) {
        return;
      }
      clearTimeout(holdTimer);
      dockDown = false;
      uiState.dragging = false;
      dock.classList.remove("stretching");
      if (activePointerId != null && dock.hasPointerCapture?.(activePointerId)) {
        try { dock.releasePointerCapture(activePointerId); } catch {}
      }
      activePointerId = null;

      if (dockMode === "pending") {
        handlePlayToggle();
      } else if (dockMode === "stretch") {
        if (curPull >= UNSTICK_PX) {
          const vw = window.innerWidth || 1024;
          const vh = window.innerHeight || 768;
          const bw = bar.offsetWidth || 356;
          const bh = bar.offsetHeight || 106;
          uiState.minimized = false;
          uiState.x = uiState.dockSide === "left" ? 72 : Math.max(72, vw - bw - 72);
          uiState.y = Math.max(16, Math.min(vh - bh - 16, vh * uiState.yFrac - bh / 2));
          uiState.playShape = core.pickRandomShape(core.EXPRESSIVE_PLAY_SHAPES, uiState.playShape);
          dock.hidden = true;
          wrap.hidden = false;
          clampAndPositionFloating();
          triggerMorph(fpCookie, uiState.playing || uiState.buffering ? uiState.playShape : "circle", 240);
          wrap.classList.remove("anim-pop");
          void wrap.offsetWidth;
          wrap.classList.add("anim-pop");
          persistDockPrefs();
        } else {
          dock.style.transform = "translate(0px, -50%) scaleX(1) scaleY(1)";
        }
      } else if (dockMode === "fan") {
        const act = activeFanAction;
        runFanAction(act);
      }
      dockMode = "idle";
      resetIdleDimTimer();
    };
    dock.addEventListener("pointerup", endDockGesture);
    dock.addEventListener("pointercancel", endDockGesture);
    dock.addEventListener("lostpointercapture", cancelStuckFan);
    dock.addEventListener("contextmenu", cancelStuckFan);
    window.addEventListener("pointerup", endDockGesture, true);
    window.addEventListener("pointercancel", cancelStuckFan, true);
    window.addEventListener("blur", cancelStuckFan);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) cancelStuckFan();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && uiState.fanOpen) cancelStuckFan();
    });
    document.addEventListener("pointerdown", (ev) => {
      if (!uiState.fanOpen || dockDown) return;
      const path = ev.composedPath ? ev.composedPath() : [];
      if (fanChips.some((c) => path.includes(c)) || path.includes(dock)) return;
      cancelStuckFan();
    }, true);

    window.addEventListener("resize", () => {
      if (uiState.visible) clampAndPositionFloating();
    });

    return {
      sync,
      setPrefs,
      isShown: () => uiState.visible,
    };
  }

  globalThis.MurmurContentUi = {
    PLAYER_OVERLAY_CSS,
    ensureBundledFonts,
    adoptDesignStyles,
    resolveEffectiveTheme,
    applyThemeToRoot,
    createFloatingPlayer,
  };
})();
