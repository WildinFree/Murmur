// Safe Chrome Offscreen Document lifecycle and message bridge (survives >30s idle closes).

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OffscreenClient {
  constructor() {
    this._creating = null;
  }

  async exists() {
    const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    return existing.length > 0;
  }

  async ensureDocument() {
    if (await this.exists()) return false;
    if (!this._creating) {
      this._creating = chrome.offscreen
        .createDocument({
          url: "offscreen.html",
          reasons: ["AUDIO_PLAYBACK"],
          justification: "Play synthesized local Kokoro speech audio.",
        })
        .finally(() => {
          this._creating = null;
        });
    }
    await this._creating;

    // Wait briefly until offscreen listener responds to OFFSCREEN_PING so cold RESET/CHUNK never races.
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const res = await chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_PING" });
        if (res?.ok) break;
      } catch {
        await sleep(35);
      }
    }
    return true;
  }

  async pingIfExists() {
    if (!(await this.exists())) return null;
    return chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_PING" }).catch(() => null);
  }

  async pingOrCreate() {
    await this.ensureDocument();
    return chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_PING" });
  }

  async reset({ sessionId, genId, volume = null, onlyIfExists = false }) {
    if (onlyIfExists && !(await this.exists())) {
      return { created: false, skipped: true };
    }
    const created = await this.ensureDocument();
    await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "OFFSCREEN_RESET",
      sessionId,
      genId,
      volume,
    });
    return { created, skipped: false };
  }

  async setVolume(volume) {
    if (!(await this.exists())) return;
    await chrome.runtime
      .sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_SET_VOLUME",
        volume,
      })
      .catch(() => {});
  }

  async replaceFromSentence({ sessionId, genId, totalSentences }) {
    const created = await this.ensureDocument();
    if (created) {
      return { created, mode: "restart", keptSentenceIndex: null, fromSentenceIndex: null };
    }
    const res = await chrome.runtime
      .sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_REPLACE_FROM_SENTENCE",
        sessionId,
        genId,
        totalSentences,
      })
      .catch(() => null);
    return { created: false, ...(res || { mode: "restart" }) };
  }

  async sendChunk(chunkPayload) {
    const created = await this.ensureDocument();
    if (created) {
      await chrome.runtime.sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_RESET",
        sessionId: chunkPayload.sessionId,
        genId: chunkPayload.genId,
        volume: chunkPayload.volume ?? null,
      });
    }
    const res = await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "OFFSCREEN_CHUNK",
      ...chunkPayload,
    });
    return { created, res };
  }

  async streamDone({ sessionId, genId }) {
    if (!(await this.exists())) {
      return { delivered: false };
    }
    await chrome.runtime
      .sendMessage({
        target: "offscreen",
        type: "OFFSCREEN_STREAM_DONE",
        sessionId,
        genId,
      })
      .catch(() => {});
    return { delivered: true };
  }

  async pause() {
    if (!(await this.exists())) return null;
    return chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_PAUSE" }).catch(() => null);
  }

  async resume(genId) {
    const created = await this.ensureDocument();
    const res = await chrome.runtime
      .sendMessage({ target: "offscreen", type: "OFFSCREEN_RESUME", genId })
      .catch(() => ({ hasActiveAudio: false }));
    return { created, hasActiveAudio: Boolean(res?.hasActiveAudio) };
  }

  async stop() {
    if (!(await this.exists())) return;
    await chrome.runtime.sendMessage({ target: "offscreen", type: "OFFSCREEN_STOP" }).catch(() => {});
  }
}
