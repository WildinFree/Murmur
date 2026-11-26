// Shared MV3 constants, default schemas, palette/theme normalization, and script classification helpers.

export const HOST_NAME = "com.murmur.tts";
export const SESSION_KEY = "murmur_session";
export const PREFS_KEY = "murmur_prefs";
export const VOICES_CATALOG_KEY = "murmur_voices";

export const VALID_PALETTES = Object.freeze([
  "expressive-lilac",
  "acid-lime",
  "cobalt",
  "sky-cyan",
  "emerald-mint",
  "bubblegum",
  "tangerine",
  "monochrome",
]);

export const DEFAULT_VOICE_BY_LANG = Object.freeze({
  en: "af_heart",
  hi: "hf_meera",
});

export const LEGACY_VOICE_ALIASES = Object.freeze({
  hf_alpha: "hf_meera",
  hf_beta: "hf_kavya",
  hm_omega: "hm_kabir",
  hm_psi: "hm_rohan",
});

export function mapLegacyVoiceId(voiceId) {
  const s = String(voiceId || "").trim();
  return LEGACY_VOICE_ALIASES[s] || s;
}

const PREFIX_LANG_GROUP = Object.freeze({
  a: "en",
  b: "en",
  h: "hi",
  e: "es",
  f: "fr",
  i: "it",
  p: "pt",
  j: "ja",
  z: "zh",
});

const LATIN_LANG_GROUPS = new Set(["en", "es", "fr", "it", "pt", "custom"]);

export function defaultPlayerDock() {
  return {
    minimized: false,
    dockSide: "right",
    yFrac: 0.72,
    x: null,
    y: null,
  };
}

export function defaultPrefs() {
  return {
    voiceByLang: { ...DEFAULT_VOICE_BY_LANG },
    lastLang: "en",
    voiceId: DEFAULT_VOICE_BY_LANG.en,
    speed: 1.0,
    volume: 1.0,
    highlightEnabled: true,
    autoScroll: true,
    autoDimEnabled: true,
    themeMode: "system",
    palette: "expressive-lilac",
    playerDock: defaultPlayerDock(),
  };
}

export function defaultSession() {
  return {
    sessionId: null,
    genId: 0,
    sourceTabId: null,
    sourceFrameId: null,
    sourceUrl: null,
    voiceId: DEFAULT_VOICE_BY_LANG.en,
    speed: 1.0,
    status: "idle", // idle | buffering | playing | paused | stopped | error
    loadingPhase: null, // starting_engine | loading_model | synthesizing | null
    sentences: [],
    currentSentenceIndex: 0,
    currentChunkIndex: 0,
    currentWord: null,
    isPreview: false,
    pausedByPreview: false,
    autoResumeAfterPreview: false,
    navSeq: 0,
    highlightEnabled: true,
    autoScroll: true,
    error: null,
    offscreenRecreatedCount: 0,
    hostConnected: false,
    hostReconnectAttempts: 0,
  };
}

export function getVoiceLangGroup(voiceId) {
  const s = String(voiceId || "").trim().toLowerCase();
  const idx = s.indexOf("_");
  if (idx === 2) {
    const ch = s[0];
    return PREFIX_LANG_GROUP[ch] || ch;
  }
  return s ? "custom" : "en";
}

export function isLatinLangGroup(langGroup) {
  return LATIN_LANG_GROUPS.has(String(langGroup || "en").toLowerCase());
}

export function normalizePaletteId(rawPalette) {
  if (rawPalette === "botanical") return "acid-lime";
  if (rawPalette === "electric-lilac") return "expressive-lilac";
  return VALID_PALETTES.includes(rawPalette) ? rawPalette : "expressive-lilac";
}

export function detectScriptLang(text) {
  const s = String(text || "");
  let devanagari = 0;
  let latin = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x0900 && code <= 0x097f) {
      devanagari += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latin += 1;
    }
  }
  if (devanagari > 0 && (latin === 0 || devanagari * 3 >= latin)) {
    return "hi";
  }
  return "en";
}
