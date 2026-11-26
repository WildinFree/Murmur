// MV3 Service Worker entrypoint wiring modular native host, offscreen audio, preferences, and playback controller.

import { PlaybackController } from "./background/playback-controller.js";
import { savePrefs } from "./shared/prefs.js";

const controller = new PlaybackController();
const CONTENT_FILES = [
  "design/ui-core.js",
  "content/extractor.js",
  "content/selection.js",
  "content/highlighter.js",
  "content/region-picker.js",
  "content/player-ui.js",
  "content.js",
];

async function broadcastPrefsToTabs(prefs, state) {
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs.sendMessage(tab.id, { type: "PREFS_UPDATE", prefs, state }).catch(() => {});
    }
  } catch {}
}

async function injectContentScriptIntoOpenTabs() {
  if (!chrome.scripting?.executeScript) return;
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: CONTENT_FILES,
        })
        .catch(() => {});
    }
  } catch {}
}

async function resolveReadableActiveTab() {
  const activeInWin = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  let tab = activeInWin?.[0];
  if (tab && /^https?:/i.test(tab.url || "")) return tab;

  // Fallback for multi-window or detached popup-tab testing: active http/https tab across windows,
  // or most recently accessed http/https tab in the current window (if a dev extension tab is focused).
  const allActive = await chrome.tabs.query({ active: true });
  const otherActive = allActive.find((t) => /^https?:/i.test(t.url || ""));
  if (otherActive) return otherActive;

  if (tab && String(tab.url || "").startsWith("chrome-extension://")) {
    const winTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const httpTabs = winTabs
      .filter((t) => /^https?:/i.test(t.url || ""))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (httpTabs.length > 0) return httpTabs[0];
  }
  return tab;
}

async function triggerRegionPickOnActiveTab() {
  const tab = await resolveReadableActiveTab();
  if (!tab?.id || !/^https?:/i.test(tab.url || "")) {
    return {
      ok: false,
      error: "Region selection only works on standard http/https webpages.",
    };
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "CMD_START_REGION_PICK" }, { frameId: 0 });
    return { ok: true, tabId: tab.id };
  } catch {
    // Attempt late injection in case tab predated permission grant or install.
    if (chrome.scripting?.executeScript) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: CONTENT_FILES,
      });
      await chrome.tabs.sendMessage(tab.id, { type: "CMD_START_REGION_PICK" }, { frameId: 0 });
      return { ok: true, tabId: tab.id };
    }
    return { ok: false, error: "Could not access page for region selection." };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  controller.ensureReconciled().catch(() => {});
  injectContentScriptIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  controller.ensureReconciled().catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "offscreen-lifecycle") return;
  port.onDisconnect.addListener(() => {
    controller.enqueueCommand(() => controller.handleOffscreenClosed()).catch(() => {});
  });
});

chrome.commands?.onCommand?.addListener((command) => {
  if (command === "start-region-select") {
    triggerRegionPickOnActiveTab().catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const sess = await controller.getSession();
  if (
    sess.sourceTabId === tabId &&
    (sess.status === "playing" || sess.status === "paused" || sess.status === "buffering")
  ) {
    await controller.enqueueCommand(() => controller.stopSpeech());
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  const sess = await controller.getSession();
  if (
    sess.sourceTabId === tabId &&
    (sess.status === "playing" || sess.status === "paused" || sess.status === "buffering")
  ) {
    await controller.enqueueCommand(() => controller.stopSpeech());
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target !== "background") return false;
  (async () => {
    switch (msg.type) {
      case "GET_STATE":
        sendResponse({ ok: true, state: await controller.getPublicState() });
        return;
      case "REFRESH_VOICES":
        sendResponse({ ok: true, state: await controller.refreshVoices() });
        return;
      case "GET_PREFS": {
        const state = await controller.getPublicState();
        sendResponse({ ok: true, prefs: state.prefs });
        return;
      }
      case "SET_PREFS": {
        const prefs = await savePrefs(msg.prefs || {});
        if (msg.prefs && msg.prefs.volume != null) {
          await controller.applyVolume(prefs.volume);
        }
        const statePatch = {
          highlightEnabled: prefs.highlightEnabled !== false,
          autoScroll: prefs.autoScroll !== false,
        };
        if (prefs.speed != null) statePatch.speed = prefs.speed;
        const sess = await controller.getSession();
        if (sess.status === "idle" || sess.status === "stopped") {
          statePatch.voiceId = prefs.voiceId;
        }
        const state = await controller.setSession(statePatch);
        const fullState = { ...state, prefs };
        broadcastPrefsToTabs(prefs, fullState);
        sendResponse({ ok: true, prefs, state: fullState });
        return;
      }
      case "CMD_SET_VOLUME": {
        const prefs = await savePrefs({ volume: msg.volume });
        await controller.applyVolume(prefs.volume);
        const state = { ...(await controller.getSession()), prefs };
        broadcastPrefsToTabs(prefs, state);
        sendResponse({ ok: true, prefs, state });
        return;
      }
      case "SET_VOICE":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.applyRuntimeParamChange({ voiceId: msg.voiceId })),
        });
        return;
      case "SET_SPEED":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.applyRuntimeParamChange({ speed: msg.speed })),
        });
        return;
      case "CMD_SPEAK": {
        const validTabId = sender.tab?.url?.startsWith("http") ? sender.tab.id : null;
        const validFrameId = validTabId != null ? (sender.frameId ?? 0) : null;
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() =>
            controller.startSpeech({
              text: msg.text,
              voiceId: msg.voiceId,
              speed: msg.speed,
              sourceTabId: validTabId,
              sourceFrameId: validFrameId,
              sourceUrl: msg.sourceUrl || sender.tab?.url || null,
            })
          ),
        });
        return;
      }
      case "CMD_START_REGION_PICK": {
        const res = await triggerRegionPickOnActiveTab();
        sendResponse(res);
        return;
      }
      case "CMD_CANCEL_REGION_PICK": {
        const tab = await resolveReadableActiveTab();
        if (tab?.id != null) {
          await chrome.tabs.sendMessage(tab.id, { type: "CMD_CANCEL_REGION_PICK" }, { frameId: 0 }).catch(() => {});
        }
        sendResponse({ ok: true });
        return;
      }
      case "CMD_PREVIEW":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.previewVoice(msg.voiceId)),
        });
        return;
      case "CMD_PAUSE":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.pauseSpeech()),
        });
        return;
      case "CMD_RESUME":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.resumeSpeech()),
        });
        return;
      case "CMD_STOP":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.stopSpeech()),
        });
        return;
      case "CMD_NEXT":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.stepSentence(1)),
        });
        return;
      case "CMD_PREV":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.stepSentence(-1)),
        });
        return;
      case "CMD_SEEK":
        sendResponse({
          ok: true,
          state: await controller.enqueueCommand(() => controller.seekToSentence(msg.index)),
        });
        return;
      case "OFFSCREEN_ACK":
        await controller.handleOffscreenAck(msg);
        sendResponse({ ok: true });
        return;
      case "PLAYBACK_TICK":
        await controller.handlePlaybackTick(msg);
        sendResponse({ ok: true });
        return;
      case "AUDIO_ENDED":
        await controller.handleAudioEnded(msg);
        sendResponse({ ok: true });
        return;
      case "PING_OFFSCREEN":
        sendResponse({ ok: true, offscreen: await controller.pingOffscreen() });
        return;
      case "HOST_DIAGNOSTICS":
        sendResponse({ ok: true, diagnostics: await controller.getHostDiagnostics() });
        return;
      default:
        sendResponse({ ok: false, error: `Unknown message type: ${msg.type}` });
        return;
    }
  })().catch(async (err) => {
    const errMsg = String(err?.message || err || "Unexpected extension error");
    console.error("Background command error:", err);
    try {
      await controller.setSession((cur) =>
        cur.status === "buffering" || cur.status === "playing"
          ? { status: "error", loadingPhase: null, error: errMsg }
          : { error: errMsg }
      );
    } catch {}
    sendResponse({ ok: false, error: errMsg });
  });
  return true;
});

// Run fast wake reconciliation so phantom buffering from killed SW never persists.
controller.ensureReconciled().catch(() => {});
