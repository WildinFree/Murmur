// Phase 9 Extension Popup Controller (Material 3 Expressive, Tucked Settings, Live Palette Sync, 100% Offline).

(() => {
  const core = globalThis.MurmurUiCore;
  if (!core) return;

  const {
    iconSvg,
    morphShapeSvg,
    EXPRESSIVE_PLAY_SHAPES,
    EXPRESSIVE_HOVER_SHAPES,
    pickRandomShape,
    splitSwatchSvg,
    createShapeAnimator,
    updateWavySliderEl,
    LANGUAGE_DISPLAY_NAMES,
    VOICES_META,
    PALETTES_META,
    SPEED_OPTIONS,
  } = core;

  const root = document.body;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const shapeAnim = createShapeAnimator(reducedMotion);

  const LANG_GROUP_ORDER = ["en", "hi", "es", "fr", "it", "pt", "ja", "zh", "custom"];

  const ui = {
    view: "main",
    speedOpen: false,
    langMenuOpen: false,
    langFilter: "en",
    initialLangSynced: false,
    renderedSignature: null,
    voicesCatalog: [...VOICES_META],
    activeVoiceId: "af_heart",
    activeSpeed: 1.0,
    prefs: {
      voiceId: "af_heart",
      speed: 1.0,
      volume: 1.0,
      highlightEnabled: true,
      autoScroll: true,
      autoDimEnabled: true,
      themeMode: "system",
      palette: "expressive-lilac",
    },
    session: null,
    previewingVoiceId: null,
    playShape: pickRandomShape(EXPRESSIVE_PLAY_SHAPES),
    wasActivePlay: false,
    wavePhase: 0,
    waveAmp: 0,
    waveRatio: 0,
    rafId: null,
    lastFrameTs: 0,
    mascot: {
      idleShape: "cookie6",
      beatStartAt: performance.now(),
      beatBaseDeg: 30,
      curAngleDeg: 30,
      effectiveTheme: "dark",
      squintLevel: 0,
      brightFlashUntil: 0,
      eyeX: 0,
      eyeY: 0,
      idleTargetX: 0,
      idleTargetY: 0,
      nextGazeAt: 0,
      blinkStartAt: 0,
      nextBlinkAt: performance.now() + 1800,
      doubleBlinkQueued: false,
      pointerX: 0,
      pointerY: 0,
      pointerInside: false,
      lastPointerAt: 0,
      followWindowUntil: 0,
      followCooldownUntil: 0,
    },
  };

  function formatSpeed(sp) {
    const n = Number(sp) || 1;
    return Number.isInteger(n) ? `${n}.0x` : `${n}x`;
  }

  function resolveEffectiveTheme(mode) {
    if (mode === "light" || mode === "dark") return mode;
    return systemDark.matches ? "dark" : "light";
  }

  function safeSend(payload) {
    return chrome.runtime.sendMessage(payload).catch((err) => ({ ok: false, error: err?.message || String(err) }));
  }

  function showNotice(msg) {
    const notice = document.getElementById("popup-notice");
    if (!msg) {
      notice.hidden = true;
      notice.textContent = "";
      return;
    }
    notice.textContent = msg;
    notice.hidden = false;
  }

  function getCatalogVoices() {
    return Array.isArray(ui.voicesCatalog) && ui.voicesCatalog.length > 0
      ? ui.voicesCatalog
      : VOICES_META;
  }

  function findVoiceById(id) {
    const list = getCatalogVoices();
    return list.find((x) => x.id === id) || null;
  }

  function inferVoiceLang(voice) {
    if (!voice) return "en";
    if (voice.lang) return voice.lang;
    const id = String(voice.id || "").toLowerCase();
    if (id.startsWith("h")) return "hi";
    if (id.startsWith("e")) return "es";
    if (id.startsWith("f")) return "fr";
    if (id.startsWith("i")) return "it";
    if (id.startsWith("p")) return "pt";
    if (id.startsWith("j")) return "ja";
    if (id.startsWith("z")) return "zh";
    return "en";
  }

  function getLanguageGroups() {
    const byLang = new Map();
    for (const v of getCatalogVoices()) {
      const lang = inferVoiceLang(v);
      const label = v.language || LANGUAGE_DISPLAY_NAMES?.[lang] || lang.toUpperCase();
      if (!byLang.has(lang)) {
        byLang.set(lang, { lang, label, voices: [] });
      }
      byLang.get(lang).voices.push(v);
    }
    const groups = Array.from(byLang.values()).map((g) => ({
      ...g,
      count: g.voices.length,
    }));
    groups.sort((a, b) => {
      const ia = LANG_GROUP_ORDER.indexOf(a.lang);
      const ib = LANG_GROUP_ORDER.indexOf(b.lang);
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      }
      return a.label.localeCompare(b.label);
    });
    return groups;
  }

  function buildMascotEyePath(cx, cy, rx, ry, squint01 = 0) {
    const f = (v) => v.toFixed(2);
    // When squinting in bright light, upper lid presses down slightly flatter for an authentic sun-squint silhouette.
    const topFlat = 1 - Math.min(0.45, squint01 * 0.38);
    const topRx = rx * (1 + squint01 * 0.14);
    const topY = cy - ry;
    const botY = cy + ry * (1 - squint01 * 0.08);
    const midY = cy + squint01 * 1.1;
    return [
      `M${f(cx)},${f(topY)}`,
      `C${f(cx + topRx * 0.92)},${f(topY + squint01 * 1.4)} ${f(cx + rx)},${f(midY - ry * 0.48 * topFlat)} ${f(cx + rx)},${f(midY)}`,
      `C${f(cx + rx)},${f(midY + ry * 0.48)} ${f(cx + rx * 0.92)},${f(botY)} ${f(cx)},${f(botY)}`,
      `C${f(cx - rx * 0.92)},${f(botY)} ${f(cx - rx)},${f(midY + ry * 0.48)} ${f(cx - rx)},${f(midY)}`,
      `C${f(cx - rx)},${f(midY - ry * 0.48 * topFlat)} ${f(cx - topRx * 0.92)},${f(topY + squint01 * 1.4)} ${f(cx)},${f(topY)} Z`,
    ].join(" ");
  }

  function renderStaticChrome() {
    document.getElementById("brand-cookie").innerHTML = morphShapeSvg("cookie6");
    document.getElementById("brand-cookie").dataset.shape = "cookie6";
    document.getElementById("brand-icon").innerHTML = iconSvg("preview", 17);
    document.getElementById("brand-eyes").innerHTML = `
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <g id="brand-eye-gaze">
          <path id="brand-eye-left" d="${buildMascotEyePath(38.8, 50, 5.8, 11.4, 0)}" fill="currentColor" />
          <path id="brand-eye-right" d="${buildMascotEyePath(61.2, 50, 5.8, 11.4, 0)}" fill="currentColor" />
        </g>
      </svg>`;

    document.getElementById("mini-prev").innerHTML = iconSvg("prev", 15);
    document.getElementById("mini-play-cookie").innerHTML = morphShapeSvg(ui.playShape);
    document.getElementById("mini-play-cookie").dataset.shape = ui.playShape;
    document.getElementById("mini-next").innerHTML = iconSvg("next", 15);
    document.getElementById("mini-stop").innerHTML = iconSvg("stop", 14);

    document.getElementById("btn-region").innerHTML = `${iconSvg("region", 15)}<span>Pick region</span>`;
    document.getElementById("lang-menu-btn").innerHTML = iconSvg("chevronDown", 14);
    document.getElementById("sw-highlight-check").innerHTML = iconSvg("check", 12);
    document.getElementById("sw-autoscroll-check").innerHTML = iconSvg("check", 12);
    document.getElementById("sw-autodim-check").innerHTML = iconSvg("check", 12);
  }

  function buildSpeedGrid() {
    const grid = document.getElementById("popup-speed-grid");
    grid.innerHTML = "";
    for (const sp of SPEED_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "m-btn m-speed-grid-btn";
      btn.dataset.speed = String(sp);
      btn.textContent = formatSpeed(sp);
      btn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        ui.speedOpen = false;
        ui.activeSpeed = sp;
        ui.prefs.speed = sp;
        syncSpeedUi();
        syncHeaderSummary();
        const res = await safeSend({ target: "background", type: "SET_SPEED", speed: sp });
        if (res?.state) applyState(res.state);
      });
      grid.appendChild(btn);
    }
  }

  function buildSwatches() {
    const row = document.getElementById("popup-swatches");
    row.innerHTML = "";
    for (const p of PALETTES_META) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "m-swatch";
      btn.dataset.paletteId = p.id;
      btn.innerHTML = splitSwatchSvg(p.s[0], p.s[1], p.s[2], 30);
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-label", `${p.label} palette`);
      btn.title = p.label;
      btn.addEventListener("click", async () => {
        ui.prefs.palette = p.id;
        applyThemeAndPrefs();
        const res = await safeSend({
          target: "background",
          type: "SET_PREFS",
          prefs: { palette: p.id },
        });
        if (res?.state) applyState(res.state);
      });
      row.appendChild(btn);
    }
  }

  function selectLanguage(lang) {
    const groups = getLanguageGroups();
    const chosenGroup = groups.find((g) => g.lang === lang) || groups[0];
    if (!chosenGroup) return;
    ui.langFilter = chosenGroup.lang;
    ui.langMenuOpen = false;

    const st = ui.session;
    const idleOrStopped = !st || !st.sentences?.length || st.status === "idle" || st.status === "stopped";
    const curVoiceObj = findVoiceById(ui.activeVoiceId);
    if (idleOrStopped && inferVoiceLang(curVoiceObj) !== chosenGroup.lang) {
      const remembered = ui.prefs?.voiceByLang?.[chosenGroup.lang];
      const nextVoiceObj =
        chosenGroup.voices.find((x) => x.id === remembered) || chosenGroup.voices[0];
      if (nextVoiceObj) {
        ui.activeVoiceId = nextVoiceObj.id;
        ui.prefs.voiceId = nextVoiceObj.id;
        syncHeaderSummary();
        safeSend({ target: "background", type: "SET_VOICE", voiceId: nextVoiceObj.id });
      }
    }
    syncLanguageSplitUi();
    ensureVoiceRowsBuilt();
  }

  function syncLanguageSplitUi() {
    const groups = getLanguageGroups();
    if (groups.length > 0 && !groups.some((g) => g.lang === ui.langFilter)) {
      ui.langFilter = groups[0].lang;
    }
    const activeGroup = groups.find((g) => g.lang === ui.langFilter) || {
      lang: "en",
      label: "English",
      count: 0,
    };

    const currentBtn = document.getElementById("lang-current-btn");
    const menuBtn = document.getElementById("lang-menu-btn");
    const menu = document.getElementById("lang-menu");
    if (!currentBtn || !menuBtn || !menu) return;

    currentBtn.textContent = `${activeGroup.label} (${activeGroup.count})`;
    menuBtn.setAttribute("aria-expanded", String(ui.langMenuOpen));
    menu.hidden = !ui.langMenuOpen;

    menu.innerHTML = "";
    for (const g of groups) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "m-btn m-lang-menu-item";
      item.dataset.langChoice = g.lang;
      item.setAttribute("role", "menuitemradio");
      const isSelected = g.lang === activeGroup.lang;
      item.setAttribute("aria-checked", String(isSelected));

      const left = document.createElement("span");
      left.className = "m-lang-item-left";
      const checkSlot = document.createElement("span");
      checkSlot.className = "m-lang-item-check";
      if (isSelected) {
        checkSlot.innerHTML = iconSvg("check", 13);
      }
      const labelSpan = document.createElement("span");
      labelSpan.textContent = g.label;
      left.append(checkSlot, labelSpan);

      const countSpan = document.createElement("span");
      countSpan.className = "m-lang-item-count";
      countSpan.textContent = String(g.count);

      item.append(left, countSpan);
      item.addEventListener("click", (ev) => {
        ev.stopPropagation();
        selectLanguage(g.lang);
      });
      menu.appendChild(item);
    }
  }

  function ensureVoiceRowsBuilt() {
    const allVoices = getCatalogVoices();
    const filtered = allVoices.filter((v) => inferVoiceLang(v) === ui.langFilter);
    const sig = `${ui.langFilter}:${filtered.map((v) => v.id).join(",")}`;
    if (ui.renderedSignature === sig) {
      syncVoiceRowStates();
      return;
    }
    ui.renderedSignature = sig;
    const list = document.getElementById("popup-voice-list");
    list.innerHTML = "";

    for (const v of filtered) {
      const item = document.createElement("div");
      item.className = "m-voice-item";
      item.dataset.voiceRow = v.id;
      item.setAttribute("role", "radio");

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "m-btn m-voice-select-area";
      selectBtn.dataset.voiceId = v.id;

      const infoSpan = document.createElement("span");
      infoSpan.className = "m-voice-info";
      const nameRow = document.createElement("span");
      nameRow.className = "m-voice-name-row";
      const nameSpan = document.createElement("span");
      nameSpan.className = "m-voice-name";
      nameSpan.textContent = v.name;
      const tagSpan = document.createElement("span");
      tagSpan.className = "m-voice-tag";
      tagSpan.textContent = v.meta;
      nameRow.append(nameSpan, tagSpan);
      const sampleSpan = document.createElement("span");
      sampleSpan.className = "m-voice-sample";
      sampleSpan.textContent = v.sample;
      infoSpan.append(nameRow, sampleSpan);
      selectBtn.appendChild(infoSpan);

      selectBtn.addEventListener("click", async () => {
        ui.activeVoiceId = v.id;
        ui.prefs.voiceId = v.id;
        syncVoiceRowStates();
        syncHeaderSummary();
        const res = await safeSend({ target: "background", type: "SET_VOICE", voiceId: v.id });
        if (res?.state) applyState(res.state);
      });

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "m-btn m-preview-btn";
      prevBtn.dataset.previewVoice = v.id;
      prevBtn.setAttribute("aria-label", `Preview ${v.name}`);
      prevBtn.innerHTML = `
        <span class="m-morph-backdrop" data-shape="circle">${morphShapeSvg("circle")}</span>
        <span class="m-glyph-front">${iconSvg("preview", 14)}</span>
      `;

      const shapeSpan = prevBtn.querySelector(".m-morph-backdrop");
      prevBtn.addEventListener("pointerenter", () => {
        if (ui.previewingVoiceId === v.id) return;
        const cur = shapeSpan.dataset.shape || "circle";
        shapeAnim.morphTo(shapeSpan, pickRandomShape(EXPRESSIVE_HOVER_SHAPES, cur), 230);
        ensureAnimLoop();
      });
      prevBtn.addEventListener("pointerleave", () => {
        if (ui.previewingVoiceId === v.id) return;
        shapeAnim.morphTo(shapeSpan, "circle", 230);
        ensureAnimLoop();
      });
      prevBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (ui.previewingVoiceId === v.id && ui.session?.isPreview) {
          ui.previewingVoiceId = null;
          syncVoiceRowStates();
          const stopRes = await safeSend({ target: "background", type: "CMD_STOP" });
          if (stopRes?.state) applyState(stopRes.state);
          return;
        }
        ui.previewingVoiceId = v.id;
        syncVoiceRowStates();
        const res = await safeSend({ target: "background", type: "CMD_PREVIEW", voiceId: v.id });
        if (res?.state) applyState(res.state);
      });

      item.append(selectBtn, prevBtn);
      list.appendChild(item);
    }
    syncVoiceRowStates();
  }

  function syncVoiceRowStates() {
    syncLanguageSplitUi();

    const rows = document.querySelectorAll("#popup-voice-list .m-voice-item");
    for (const row of rows) {
      const vid = row.dataset.voiceRow;
      const isActive = vid === ui.activeVoiceId;
      const isPrev = vid === ui.previewingVoiceId;
      row.classList.toggle("active", isActive);
      row.setAttribute("aria-checked", String(isActive));

      const prevBtn = row.querySelector(".m-preview-btn");
      const shapeSpan = prevBtn?.querySelector(".m-morph-backdrop");
      const glyphSpan = prevBtn?.querySelector(".m-glyph-front");
      if (!prevBtn || !shapeSpan || !glyphSpan) continue;

      const wasPrev = prevBtn.getAttribute("data-previewing") === "true";
      prevBtn.setAttribute("data-previewing", String(isPrev));
      if (isPrev && !wasPrev) {
        shapeSpan.classList.add("m-is-spinning");
        shapeAnim.morphTo(shapeSpan, pickRandomShape(EXPRESSIVE_PLAY_SHAPES, "circle"), 220);
        glyphSpan.innerHTML = iconSvg("stop", 14);
        ensureAnimLoop();
      } else if (!isPrev && wasPrev) {
        shapeSpan.classList.remove("m-is-spinning");
        shapeAnim.morphTo(shapeSpan, "circle", 220);
        glyphSpan.innerHTML = iconSvg("preview", 14);
        ensureAnimLoop();
      }
    }
  }

  function applyThemeAndPrefs() {
    const pal = ui.prefs.palette || "expressive-lilac";
    const themeMode = ui.prefs.themeMode || "system";
    const effective = resolveEffectiveTheme(themeMode);
    const prevEffective = ui.mascot.effectiveTheme;
    ui.mascot.effectiveTheme = effective;
    if (effective === "light" && prevEffective !== "light") {
      // Switching into light mode triggers an expressive brief bright-sun squint before relaxing into daylight squint
      ui.mascot.brightFlashUntil = performance.now() + 720;
    } else if (effective === "dark") {
      ui.mascot.brightFlashUntil = 0;
    }

    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      el.setAttribute("data-murmur-root", "");
      el.setAttribute("data-palette", pal);
      el.setAttribute("data-theme", effective);
    }

    document.getElementById("chk-highlight").checked = ui.prefs.highlightEnabled !== false;
    document.getElementById("chk-autoscroll").checked = ui.prefs.autoScroll !== false;
    document.getElementById("chk-autodim").checked = ui.prefs.autoDimEnabled !== false;

    for (const btn of document.querySelectorAll("#settings-theme-group [data-theme-choice]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.themeChoice === themeMode));
    }

    for (const sw of document.querySelectorAll("#popup-swatches [data-palette-id]")) {
      sw.setAttribute("aria-checked", String(sw.dataset.paletteId === pal));
    }
    const activePal = PALETTES_META.find((p) => p.id === pal) || PALETTES_META[0];
    document.getElementById("palette-active-label").textContent = activePal.label;
  }

  function syncSpeedUi() {
    const label = formatSpeed(ui.activeSpeed);
    const btn = document.getElementById("popup-speed-btn");
    const grid = document.getElementById("popup-speed-grid");
    btn.innerHTML = `${iconSvg("speed", 15)}<span>${label}</span>${iconSvg("chevronDown", 14)}`;
    btn.setAttribute("aria-expanded", String(ui.speedOpen));
    grid.hidden = !ui.speedOpen;
    for (const item of grid.querySelectorAll("[data-speed]")) {
      const sp = Number(item.dataset.speed);
      item.setAttribute("aria-pressed", String(Math.abs(sp - ui.activeSpeed) < 0.01));
    }
  }

  function syncHeaderSummary() {
    const isSettings = ui.view === "settings";
    const allVoices = getCatalogVoices();
    const v = findVoiceById(ui.activeVoiceId) || allVoices[0];
    document.getElementById("popup-main-view").hidden = isSettings;
    document.getElementById("popup-settings-view").hidden = !isSettings;

    const settingsBtn = document.getElementById("popup-settings-btn");
    settingsBtn.innerHTML = iconSvg(isSettings ? "back" : "settings", 18);
    settingsBtn.setAttribute("aria-pressed", String(isSettings));
    settingsBtn.setAttribute("aria-label", isSettings ? "Back to reader" : "Open settings");

    document.getElementById("popup-header-title").textContent = isSettings ? "Settings" : "Murmur";
    const subEl = document.getElementById("popup-active-summary");
    if (isSettings) {
      subEl.textContent = "Preferences & appearance";
    } else if (ui.session?.isPreview && (ui.session.status === "playing" || ui.session.status === "buffering")) {
      const pv = findVoiceById(ui.previewingVoiceId);
      subEl.textContent = pv ? `Previewing ${pv.name}` : "Previewing voice...";
    } else {
      subEl.textContent = `${v?.name || "Heart"} · ${formatSpeed(ui.activeSpeed)}`;
    }
  }

  function syncEngineBanner() {
    const st = ui.session;
    const banner = document.getElementById("popup-banner");
    const iconEl = document.getElementById("banner-icon");
    const textEl = document.getElementById("banner-text");
    const ctaEl = document.getElementById("banner-cta");

    if (st?.status === "error" && st.error) {
      banner.hidden = false;
      banner.className = "m-banner error";
      iconEl.innerHTML = iconSvg("warning", 16);
      textEl.textContent = st.error;
      ctaEl.hidden = false;
      return;
    }

    if (st?.status === "buffering" && (st.loadingPhase === "starting_engine" || st.loadingPhase === "loading_model")) {
      banner.hidden = false;
      banner.className = "m-banner loading";
      iconEl.innerHTML = iconSvg("preview", 16);
      textEl.textContent =
        st.loadingPhase === "loading_model"
          ? "Loading local Kokoro voice model..."
          : "Starting local Kokoro speech engine...";
      ctaEl.hidden = true;
      return;
    }

    banner.hidden = true;
  }

  function sourceLabelFromUrl(url) {
    if (!url) return "Active page · Kokoro";
    try {
      const host = new URL(url).hostname;
      return host ? `${host} · Kokoro` : "Active page · Kokoro";
    } catch {
      return "Active page · Kokoro";
    }
  }

  function renderWavyProgress() {
    const slider = document.getElementById("mini-wavy-slider");
    if (!slider || document.getElementById("popup-mini-bar").hidden) return;
    const w = Math.max(180, Math.round(slider.clientWidth || 300));
    updateWavySliderEl(slider, w, 20, 3.2, ui.waveRatio, ui.wavePhase, ui.waveAmp);
  }

  function syncMiniPlayerAndBrand() {
    const st = ui.session;
    const hasReading = Boolean(st?.sentences?.length > 0 && st.status !== "idle" && st.status !== "stopped");
    const miniBar = document.getElementById("popup-mini-bar");
    miniBar.hidden = !hasReading;

    const readingActivePlay = Boolean(
      hasReading && !st.isPreview && (st.status === "playing" || st.status === "buffering")
    );
    const anyActivePlay = Boolean(
      st && (st.status === "playing" || st.status === "buffering")
    );

    if (anyActivePlay && !ui.wasActivePlay) {
      ui.playShape = pickRandomShape(EXPRESSIVE_PLAY_SHAPES, ui.playShape);
    }
    ui.wasActivePlay = anyActivePlay;

    const brandMark = document.getElementById("brand-mark");
    const brandCookie = document.getElementById("brand-cookie");
    const isSettings = ui.view === "settings";
    brandMark.setAttribute("data-playing", String(anyActivePlay));
    brandMark.setAttribute("data-view", ui.view);
    brandCookie.classList.remove("m-is-spinning");

    if (anyActivePlay) {
      shapeAnim.morphTo(brandCookie, ui.playShape, 280);
    } else if (isSettings) {
      shapeAnim.morphTo(brandCookie, "gear8", 300);
    } else {
      const targetShape = ui.mascot.idleShape || "cookie6";
      shapeAnim.morphTo(brandCookie, targetShape, 320);
    }

    if (!hasReading) {
      ensureAnimLoop();
      return;
    }

    const total = Math.max(1, st.sentences.length);
    const idx = Math.min(total, (st.currentSentenceIndex ?? 0) + 1);
    ui.waveRatio = idx / total;

    const statusWord =
      st.isPreview && (st.status === "playing" || st.status === "buffering")
        ? "Preview · Tap Play to resume"
        : st.status === "playing"
          ? "Speaking"
          : st.status === "buffering"
            ? "Buffering"
            : st.status === "error"
              ? "Paused (Error)"
              : "Paused";

    document.getElementById("mini-source-text").textContent = sourceLabelFromUrl(st.sourceUrl);
    document.getElementById("mini-progress-text").textContent = `${idx}/${total} · ${statusWord}`;

    const slider = document.getElementById("mini-wavy-slider");
    slider.setAttribute("aria-valuemax", String(total));
    slider.setAttribute("aria-valuenow", String(idx));

    const playBtn = document.getElementById("mini-play");
    const playCookie = document.getElementById("mini-play-cookie");
    const playIcon = document.getElementById("mini-play-icon");
    playBtn.setAttribute("data-playing", String(readingActivePlay));
    playBtn.setAttribute("aria-label", readingActivePlay ? "Pause reading" : "Resume reading");
    playIcon.innerHTML = iconSvg(readingActivePlay ? "pause" : "play", 15);
    playCookie.classList.toggle("m-is-spinning", readingActivePlay);
    shapeAnim.morphTo(playCookie, readingActivePlay ? ui.playShape : "circle", 260);

    if (st.isPreview || !readingActivePlay) {
      ui.waveAmp = 0;
    }
    renderWavyProgress();
    ensureAnimLoop();
  }

  function easeInOutQuint(t) {
    return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
  }

  function stepBrandMascot(now, dt) {
    const m = ui.mascot;
    const brandCookie = document.getElementById("brand-cookie");
    const brandSvg = brandCookie?.querySelector("svg");
    const gazeEl = document.getElementById("brand-eye-gaze");
    const leftEyeEl = document.getElementById("brand-eye-left");
    const rightEyeEl = document.getElementById("brand-eye-right");
    const st = ui.session;
    const anyActivePlay = Boolean(st && (st.status === "playing" || st.status === "buffering"));
    const isSettings = ui.view === "settings";
    const reduced = reducedMotion.matches;

    // 1. Backdrop rotation + random shape cycling while idle (_/\_ middle-ease curve)
    if (brandSvg) {
      if (reduced) {
        brandSvg.style.transform = isSettings ? "rotate(0deg)" : "rotate(30deg)";
      } else if (anyActivePlay) {
        m.curAngleDeg = (m.curAngleDeg + dt * 42) % 3600;
        brandSvg.style.transform = `rotate(${m.curAngleDeg.toFixed(2)}deg)`;
      } else if (isSettings) {
        m.curAngleDeg = (m.curAngleDeg + dt * 16) % 3600;
        brandSvg.style.transform = `rotate(${m.curAngleDeg.toFixed(2)}deg)`;
      } else {
        const beatMs = 2400;
        const elapsed = now - m.beatStartAt;
        if (elapsed >= beatMs) {
          const steps = Math.floor(elapsed / beatMs);
          m.beatStartAt += steps * beatMs;
          m.beatBaseDeg = (m.beatBaseDeg + steps * 90) % 3600;
          m.idleShape = pickRandomShape(EXPRESSIVE_PLAY_SHAPES, m.idleShape);
          shapeAnim.morphTo(brandCookie, m.idleShape, 640);
        }
        const phase = Math.max(0, Math.min(1, (now - m.beatStartAt) / beatMs));
        m.curAngleDeg = m.beatBaseDeg + 90 * easeInOutQuint(phase);
        brandSvg.style.transform = `rotate(${m.curAngleDeg.toFixed(2)}deg)`;
      }
    }

    if (anyActivePlay || !gazeEl || !leftEyeEl || !rightEyeEl) return false;

    // 2. Eye gaze target: occasionally follow cursor (~3s attention window), otherwise look around calmly
    let targetX = 0;
    let targetY = 0;
    const pointerRecent = m.pointerInside && now - m.lastPointerAt < 1800 && now < m.followWindowUntil;
    if (pointerRecent) {
      const mark = document.getElementById("brand-mark");
      const r = mark?.getBoundingClientRect();
      if (r && r.width > 0) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = m.pointerX - cx;
        const dy = m.pointerY - cy;
        const dist = Math.hypot(dx, dy);
        const norm = dist > 1 ? Math.min(1, dist / 140) / dist : 0;
        targetX = dx * norm * 4.4;
        targetY = dy * norm * 3.6;
      }
    } else if (!reduced) {
      if (now >= m.nextGazeAt) {
        m.nextGazeAt = now + 1700 + Math.random() * 1900;
        const roll = Math.random();
        if (roll < 0.34) {
          m.idleTargetX = 0;
          m.idleTargetY = 0;
        } else {
          m.idleTargetX = (Math.random() * 2 - 1) * 3.8;
          m.idleTargetY = (Math.random() * 2 - 1) * 2.2;
        }
      }
      targetX = m.idleTargetX;
      targetY = m.idleTargetY;
    }

    const followLerp = reduced ? 1 : 1 - Math.exp(-dt * 9.5);
    m.eyeX += (targetX - m.eyeX) * followLerp;
    m.eyeY += (targetY - m.eyeY) * followLerp;
    gazeEl.setAttribute("transform", `translate(${m.eyeX.toFixed(2)} ${m.eyeY.toFixed(2)})`);

    // 3. Light mode bright sun-squint + brief bright-flash squint reaction on toggle
    const isFlashBright = !reduced && now < m.brightFlashUntil;
    const desiredSquint = isFlashBright ? 0.92 : m.effectiveTheme === "light" ? 0.44 : 0.0;
    const squintLerp = reduced ? 1 : 1 - Math.exp(-dt * 7.5);
    m.squintLevel += (desiredSquint - m.squintLevel) * squintLerp;

    // 4. Natural blinks
    let blinkFactor = 0;
    if (!reduced) {
      if (!m.blinkStartAt && now >= m.nextBlinkAt) {
        m.blinkStartAt = now;
        m.doubleBlinkQueued = !m.doubleBlinkQueued && Math.random() < 0.28;
      }
      if (m.blinkStartAt) {
        const blinkDur = 210;
        const bEl = now - m.blinkStartAt;
        if (bEl >= blinkDur) {
          m.blinkStartAt = 0;
          m.nextBlinkAt = m.doubleBlinkQueued ? now + 140 : now + 2300 + Math.random() * 2500;
        } else {
          blinkFactor = Math.sin((bEl / blinkDur) * Math.PI);
        }
      }
    }

    const baseRy = 11.4 - m.squintLevel * 5.2;
    const ry = Math.max(1.0, baseRy * (1 - blinkFactor * 0.92));
    const rx = 5.6 + m.squintLevel * 0.9 + blinkFactor * 0.6;
    const lidSquint = Math.max(m.squintLevel, blinkFactor * 0.4);
    leftEyeEl.setAttribute("d", buildMascotEyePath(38.8, 50, rx, ry, lidSquint));
    rightEyeEl.setAttribute("d", buildMascotEyePath(61.2, 50, rx, ry, lidSquint));

    return !reduced;
  }

  function tickAnimations(now) {
    ui.rafId = null;
    if (document.hidden) return;
    const dt = ui.lastFrameTs ? Math.min(0.05, (now - ui.lastFrameTs) / 1000) : 0.016;
    ui.lastFrameTs = now;

    const morphActive = shapeAnim.step(now);
    const mascotActive = stepBrandMascot(now, dt);
    const st = ui.session;
    const miniPlaying = Boolean(
      !document.getElementById("popup-mini-bar").hidden &&
      st &&
      !st.isPreview &&
      (st.status === "playing" || st.status === "buffering") &&
      !reducedMotion.matches
    );

    const targetAmp = miniPlaying ? 2.8 : 0;
    const diff = targetAmp - ui.waveAmp;
    const ampSettling = Math.abs(diff) > 0.02;
    ui.waveAmp = ampSettling ? ui.waveAmp + diff * Math.min(1, dt * 10) : targetAmp;

    if (miniPlaying || ampSettling) {
      if (miniPlaying) ui.wavePhase += dt * 3.8;
      renderWavyProgress();
    }

    if (morphActive || mascotActive || miniPlaying || ampSettling) {
      ui.rafId = requestAnimationFrame(tickAnimations);
    } else {
      ui.lastFrameTs = 0;
    }
  }

  function ensureAnimLoop() {
    if (ui.rafId !== null || document.hidden) return;
    ui.lastFrameTs = 0;
    ui.rafId = requestAnimationFrame(tickAnimations);
  }

  function applyState(st) {
    if (!st) return;
    ui.session = st;
    if (Array.isArray(st.voices) && st.voices.length > 0) {
      ui.voicesCatalog = st.voices;
    }
    if (st.prefs) {
      ui.prefs = { ...ui.prefs, ...st.prefs };
    }
    if (st.voiceId) ui.activeVoiceId = st.voiceId;
    if (st.speed != null) ui.activeSpeed = Number(st.speed) || 1.0;

    // Repair stale voiceId from previous builds or removed language packs
    const catalog = getCatalogVoices();
    if (catalog.length > 0 && !findVoiceById(ui.activeVoiceId)) {
      const fallback = catalog.find((x) => x.id === "af_heart") || catalog[0];
      if (fallback) {
        ui.activeVoiceId = fallback.id;
        ui.prefs.voiceId = fallback.id;
        safeSend({ target: "background", type: "SET_VOICE", voiceId: fallback.id });
      }
    }

    if (!st.isPreview || (st.status !== "playing" && st.status !== "buffering")) {
      ui.previewingVoiceId = null;
    }

    if (!ui.initialLangSynced) {
      ui.initialLangSynced = true;
      const isActiveReading = Boolean(
        st.sentences?.length > 0 &&
        st.status !== "idle" &&
        st.status !== "stopped" &&
        !st.isPreview
      );
      if (isActiveReading) {
        ui.langFilter = inferVoiceLang(findVoiceById(ui.activeVoiceId) || { id: ui.activeVoiceId });
      } else {
        const curLang = inferVoiceLang(findVoiceById(ui.activeVoiceId) || { id: ui.activeVoiceId });
        if (curLang === "hi" && ui.prefs?.lastLang !== "hi") {
          const enVoice = ui.prefs?.voiceByLang?.en || "af_heart";
          ui.activeVoiceId = enVoice;
          ui.prefs.voiceId = enVoice;
          ui.langFilter = "en";
          safeSend({ target: "background", type: "SET_VOICE", voiceId: enVoice });
        } else {
          ui.langFilter = curLang || "en";
        }
      }
    }

    applyThemeAndPrefs();
    ensureVoiceRowsBuilt();
    syncSpeedUi();
    syncHeaderSummary();
    syncEngineBanner();
    syncMiniPlayerAndBrand();
  }

  function bindControls() {
    document.getElementById("popup-settings-btn").addEventListener("click", () => {
      ui.view = ui.view === "settings" ? "main" : "settings";
      ui.speedOpen = false;
      ui.langMenuOpen = false;
      syncSpeedUi();
      syncLanguageSplitUi();
      syncHeaderSummary();
      syncMiniPlayerAndBrand();
    });

    // Subtle occasional cursor tracking: follows pointer for ~2.6s when moved, then looks around naturally
    document.addEventListener("pointermove", (ev) => {
      const m = ui.mascot;
      const now = performance.now();
      m.pointerX = ev.clientX;
      m.pointerY = ev.clientY;
      m.pointerInside = true;
      m.lastPointerAt = now;
      if (now >= m.followWindowUntil && now >= m.followCooldownUntil) {
        m.followWindowUntil = now + 2600;
        m.followCooldownUntil = now + 4800;
      }
    });
    document.addEventListener("pointerleave", () => {
      ui.mascot.pointerInside = false;
    });

    const toggleLangMenu = (ev) => {
      ev.stopPropagation();
      ui.speedOpen = false;
      syncSpeedUi();
      ui.langMenuOpen = !ui.langMenuOpen;
      syncLanguageSplitUi();
    };
    document.getElementById("lang-menu-btn").addEventListener("click", toggleLangMenu);
    document.getElementById("lang-current-btn").addEventListener("click", toggleLangMenu);

    document.getElementById("popup-speed-btn").addEventListener("click", (ev) => {
      ev.stopPropagation();
      ui.langMenuOpen = false;
      syncLanguageSplitUi();
      ui.speedOpen = !ui.speedOpen;
      syncSpeedUi();
    });

    document.getElementById("btn-region").addEventListener("click", async () => {
      showNotice("");
      ui.speedOpen = false;
      syncSpeedUi();
      const res = await safeSend({ target: "background", type: "CMD_START_REGION_PICK" });
      if (!res?.ok) {
        showNotice(res?.error || "Open any standard webpage to pick a region.");
        return;
      }
      // Close true browser action popup overlay cleanly without closing standalone test tabs.
      try {
        if (chrome.tabs?.getCurrent) {
          chrome.tabs.getCurrent((curTab) => {
            if (!curTab) window.close();
          });
        }
      } catch {}
    });

    document.getElementById("mini-prev").addEventListener("click", async () => {
      const res = await safeSend({ target: "background", type: "CMD_PREV" });
      if (res?.state) applyState(res.state);
    });
    document.getElementById("mini-next").addEventListener("click", async () => {
      const res = await safeSend({ target: "background", type: "CMD_NEXT" });
      if (res?.state) applyState(res.state);
    });
    document.getElementById("mini-stop").addEventListener("click", async () => {
      const res = await safeSend({ target: "background", type: "CMD_STOP" });
      if (res?.state) applyState(res.state);
    });
    document.getElementById("mini-play").addEventListener("click", async () => {
      const st = ui.session;
      const shouldPause = Boolean(st && !st.isPreview && (st.status === "playing" || st.status === "buffering"));
      const res = await safeSend({
        target: "background",
        type: shouldPause ? "CMD_PAUSE" : "CMD_RESUME",
      });
      if (res?.state) applyState(res.state);
    });

    // Interactive wavy seek scrubber in popup mini player
    const miniSlider = document.getElementById("mini-wavy-slider");
    const seekFromClientX = async (clientX) => {
      const total = ui.session?.sentences?.length || 0;
      if (total <= 1) return;
      const rect = miniSlider.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const targetIdx = Math.max(0, Math.min(total - 1, Math.round(frac * (total - 1))));
      ui.waveRatio = (targetIdx + 1) / total;
      renderWavyProgress();
      const res = await safeSend({ target: "background", type: "CMD_SEEK", index: targetIdx });
      if (res?.state) applyState(res.state);
    };
    miniSlider.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      seekFromClientX(ev.clientX);
    });
    miniSlider.addEventListener("keydown", async (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const delta = ev.key === "ArrowRight" ? 1 : -1;
      const res = await safeSend({ target: "background", type: delta > 0 ? "CMD_NEXT" : "CMD_PREV" });
      if (res?.state) applyState(res.state);
    });

    // Tucked Settings switches
    document.getElementById("chk-highlight").addEventListener("change", async (ev) => {
      const highlightEnabled = ev.target.checked;
      ui.prefs.highlightEnabled = highlightEnabled;
      const res = await safeSend({
        target: "background",
        type: "SET_PREFS",
        prefs: { highlightEnabled },
      });
      if (res?.state) applyState(res.state);
    });

    document.getElementById("chk-autoscroll").addEventListener("change", async (ev) => {
      const autoScroll = ev.target.checked;
      ui.prefs.autoScroll = autoScroll;
      const res = await safeSend({
        target: "background",
        type: "SET_PREFS",
        prefs: { autoScroll },
      });
      if (res?.state) applyState(res.state);
    });

    document.getElementById("chk-autodim").addEventListener("change", async (ev) => {
      const autoDimEnabled = ev.target.checked;
      ui.prefs.autoDimEnabled = autoDimEnabled;
      const res = await safeSend({
        target: "background",
        type: "SET_PREFS",
        prefs: { autoDimEnabled },
      });
      if (res?.state) applyState(res.state);
    });

    for (const btn of document.querySelectorAll("#settings-theme-group [data-theme-choice]")) {
      btn.addEventListener("click", async () => {
        const themeMode = btn.dataset.themeChoice;
        ui.prefs.themeMode = themeMode;
        applyThemeAndPrefs();
        const res = await safeSend({
          target: "background",
          type: "SET_PREFS",
          prefs: { themeMode },
        });
        if (res?.state) applyState(res.state);
      });
    }

    document.getElementById("banner-cta").addEventListener("click", async () => {
      const st = ui.session;
      if (st?.sentences?.length > 0 && !st.isPreview) {
        const res = await safeSend({ target: "background", type: "CMD_RESUME" });
        if (res?.state) applyState(res.state);
        return;
      }
      await safeSend({ target: "background", type: "PING_OFFSCREEN" });
      const res = await safeSend({ target: "background", type: "GET_STATE" });
      if (res?.state) applyState(res.state);
    });

    document.addEventListener("click", (ev) => {
      if (ui.speedOpen && !ev.target.closest("#popup-speed-grid") && !ev.target.closest("#popup-speed-btn")) {
        ui.speedOpen = false;
        syncSpeedUi();
      }
      if (ui.langMenuOpen && !ev.target.closest("#lang-split-wrap")) {
        ui.langMenuOpen = false;
        syncLanguageSplitUi();
      }
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      if (ui.speedOpen) {
        ui.speedOpen = false;
        syncSpeedUi();
      }
      if (ui.langMenuOpen) {
        ui.langMenuOpen = false;
        syncLanguageSplitUi();
      }
    });

    systemDark.addEventListener?.("change", () => {
      if (ui.prefs.themeMode === "system") applyThemeAndPrefs();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (ui.rafId !== null) {
          cancelAnimationFrame(ui.rafId);
          ui.rafId = null;
        }
      } else {
        ensureAnimLoop();
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.target === "popup" && msg?.type === "STATE_UPDATE" && msg.state) {
      applyState(msg.state);
    }
  });

  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes?.murmur_prefs?.newValue) return;
    ui.prefs = { ...ui.prefs, ...changes.murmur_prefs.newValue };
    applyThemeAndPrefs();
  });

  async function init() {
    renderStaticChrome();
    buildSpeedGrid();
    buildSwatches();
    bindControls();
    ensureVoiceRowsBuilt();
    applyThemeAndPrefs();
    syncSpeedUi();
    syncHeaderSummary();
    syncMiniPlayerAndBrand();
    ensureAnimLoop();

    const res = await safeSend({ target: "background", type: "GET_STATE" });
    if (res?.state) {
      applyState(res.state);
    } else if (res?.error) {
      showNotice(res.error);
    }

    // Live refresh of model/voices/*.pt via lightweight router without blocking initial render
    safeSend({ target: "background", type: "REFRESH_VOICES" }).then((liveRes) => {
      if (liveRes?.state) applyState(liveRes.state);
    });
  }

  init().catch((err) => showNotice(String(err?.message || err)));
})();
