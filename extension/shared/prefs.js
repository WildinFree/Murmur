// Persistent user preferences in chrome.storage.local (multi-language voices, theme/palette, & dock memory).

import {
  DEFAULT_VOICE_BY_LANG,
  PREFS_KEY,
  defaultPlayerDock,
  defaultPrefs,
  detectScriptLang,
  getVoiceLangGroup,
  isLatinLangGroup,
  mapLegacyVoiceId,
  normalizePaletteId,
} from "./constants.js";

function normalizePlayerDock(rawDock) {
  const base = defaultPlayerDock();
  if (!rawDock || typeof rawDock !== "object") return base;
  const dockSide = rawDock.dockSide === "left" ? "left" : "right";
  const yFrac = Number.isFinite(Number(rawDock.yFrac))
    ? Math.max(0.14, Math.min(0.86, Number(rawDock.yFrac)))
    : base.yFrac;
  const x = typeof rawDock.x === "number" && Number.isFinite(rawDock.x) ? rawDock.x : null;
  const y = typeof rawDock.y === "number" && Number.isFinite(rawDock.y) ? rawDock.y : null;
  return {
    minimized: Boolean(rawDock.minimized),
    dockSide,
    yFrac,
    x,
    y,
  };
}

export function normalizePrefs(raw) {
  const base = defaultPrefs();
  const data = raw && typeof raw === "object" ? raw : {};
  const rawMap = data.voiceByLang && typeof data.voiceByLang === "object" ? data.voiceByLang : {};
  const fallbackVoice =
    typeof data.voiceId === "string" && data.voiceId ? mapLegacyVoiceId(data.voiceId) : null;
  const fallbackLang = fallbackVoice ? getVoiceLangGroup(fallbackVoice) : base.lastLang;

  const voiceByLang = { ...DEFAULT_VOICE_BY_LANG };
  for (const [k, v] of Object.entries(rawMap)) {
    if (typeof v === "string" && v) {
      voiceByLang[k] = mapLegacyVoiceId(v);
    }
  }
  if (fallbackVoice && !voiceByLang[fallbackLang]) {
    voiceByLang[fallbackLang] = fallbackVoice;
  }

  const lastLang =
    typeof data.lastLang === "string" && data.lastLang
      ? data.lastLang
      : fallbackLang;
  const activeVoice = fallbackVoice || voiceByLang[lastLang] || DEFAULT_VOICE_BY_LANG.en;
  const rawSpeed = Number(data.speed);
  const speed = Number.isFinite(rawSpeed) ? Math.max(0.5, Math.min(2.0, rawSpeed)) : base.speed;
  const rawVolume = Number(data.volume);
  const volume = Number.isFinite(rawVolume) ? Math.max(0, Math.min(1, rawVolume)) : base.volume;
  const themeMode =
    data.themeMode === "light" || data.themeMode === "dark" || data.themeMode === "system"
      ? data.themeMode
      : base.themeMode;

  return {
    ...base,
    ...data,
    voiceByLang,
    lastLang,
    voiceId: activeVoice,
    speed,
    volume,
    autoDimEnabled: data.autoDimEnabled !== false,
    themeMode,
    palette: normalizePaletteId(data.palette),
    playerDock: normalizePlayerDock(data.playerDock),
  };
}

export async function getPrefs() {
  const stored = await chrome.storage.local.get(PREFS_KEY);
  return normalizePrefs(stored[PREFS_KEY]);
}

export async function savePrefs(patch) {
  const cur = await getPrefs();
  const merged = normalizePrefs({
    ...cur,
    ...(patch || {}),
    voiceByLang: {
      ...cur.voiceByLang,
      ...(patch?.voiceByLang || {}),
    },
    playerDock: patch?.playerDock
      ? { ...cur.playerDock, ...patch.playerDock }
      : cur.playerDock,
  });
  await chrome.storage.local.set({ [PREFS_KEY]: merged });
  return merged;
}

export async function recordVoiceChoice(voiceId) {
  if (!voiceId) return getPrefs();
  const lang = getVoiceLangGroup(voiceId);
  return savePrefs({
    lastLang: lang,
    voiceId,
    voiceByLang: { [lang]: voiceId },
  });
}

export function resolveVoiceForText({ explicitVoiceId, text, prefs }) {
  const normalized = normalizePrefs(prefs);
  if (explicitVoiceId) {
    return explicitVoiceId;
  }
  const scriptLang = detectScriptLang(text);
  if (scriptLang !== "en") {
    return normalized.voiceByLang[scriptLang] || normalized.voiceId || DEFAULT_VOICE_BY_LANG.en;
  }
  // Keep user's active Latin-script voice (EN/ES/FR/IT/PT/custom) unless a non-Latin voice was left active.
  const activeLang = getVoiceLangGroup(normalized.voiceId);
  if (isLatinLangGroup(activeLang)) {
    return normalized.voiceId;
  }
  return normalized.voiceByLang.en || DEFAULT_VOICE_BY_LANG.en;
}
