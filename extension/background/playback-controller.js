// Authoritative MV3 playback state machine, smart mid-speech switching, preview auto-resume, and host recovery.

import { SESSION_KEY, VOICES_CATALOG_KEY, defaultSession } from "../shared/constants.js";
import { getPrefs, recordVoiceChoice, resolveVoiceForText, savePrefs } from "../shared/prefs.js";
import { NativeHostManager } from "./native-host.js";
import { OffscreenClient } from "./offscreen-client.js";

function toSentenceTextList(sentences) {
  return (sentences || []).map((s) => (typeof s === "string" ? s : s.text));
}

export class PlaybackController {
  constructor() {
    this._sessionQueue = Promise.resolve();
    this._commandQueue = Promise.resolve();
    this._reconcilePromise = null;
    this._sessionCache = null;
    this._voicesCache = null;
    this._voicesWaiters = [];
    this._persistTimer = null;
    this._streamDoneGenId = 0;
    this._offscreen = new OffscreenClient();
    this._host = new NativeHostManager({
      onMessage: (msg) => this._handleHostMessage(msg),
      onDisconnect: (info) => this._handleHostDisconnect(info),
      onMessageError: (err, msg) => this._handleHostMessageError(err, msg),
    });
  }

  enqueueCommand(fn) {
    const run = this._commandQueue.then(async () => {
      await this.ensureReconciled();
      return fn();
    }, async () => {
      await this.ensureReconciled();
      return fn();
    });
    this._commandQueue = run.catch(() => {});
    return run;
  }

  async _readSessionUncached() {
    const data = await chrome.storage.session.get(SESSION_KEY);
    return { ...defaultSession(), ...(data[SESSION_KEY] || {}) };
  }

  async getSession() {
    if (!this._sessionCache) {
      this._sessionCache = await this._readSessionUncached();
    }
    return { ...this._sessionCache };
  }

  setSession(patchOrFn, { persist = "immediate" } = {}) {
    const run = this._sessionQueue.then(async () => {
      if (!this._sessionCache) {
        this._sessionCache = await this._readSessionUncached();
      }
      const cur = this._sessionCache;
      const patch = typeof patchOrFn === "function" ? patchOrFn(cur) : patchOrFn;
      if (!patch) return cur;
      const next = { ...cur, ...patch };
      this._sessionCache = next;
      this._broadcastState(next);

      if (persist === "coalesce") {
        if (!this._persistTimer) {
          this._persistTimer = setTimeout(() => {
            this._persistTimer = null;
            if (this._sessionCache) {
              chrome.storage.session.set({ [SESSION_KEY]: this._sessionCache }).catch(() => {});
            }
          }, 420);
        }
      } else {
        if (this._persistTimer) {
          clearTimeout(this._persistTimer);
          this._persistTimer = null;
        }
        await chrome.storage.session.set({ [SESSION_KEY]: next });
      }
      return next;
    });
    this._sessionQueue = run.catch(() => {});
    return run;
  }

  async applyVolume(volume) {
    await this._offscreen.setVolume(volume);
  }

  _broadcastState(state) {
    chrome.runtime.sendMessage({ target: "popup", type: "STATE_UPDATE", state }).catch(() => {});
    if (state.sourceTabId != null) {
      chrome.tabs.sendMessage(state.sourceTabId, { type: "STATE_UPDATE", state }).catch(() => {});
    }
  }

  async ensureReconciled() {
    if (!this._reconcilePromise) {
      this._reconcilePromise = this._reconcileOnWake();
    }
    return this._reconcilePromise;
  }

  async _reconcileOnWake() {
    const [sess, prefs] = await Promise.all([this.getSession(), getPrefs()]);
    if (sess.status === "idle" && !sess.sentences.length) {
      if (sess.voiceId !== prefs.voiceId || sess.speed !== prefs.speed) {
        await this.setSession({ voiceId: prefs.voiceId, speed: prefs.speed });
      }
      return;
    }

    if (sess.status === "playing" || sess.status === "buffering") {
      const ping = await this._offscreen.pingIfExists();
      const hasAudio = Boolean(ping && ping.activeSources > 0);
      if (!hasAudio && !this._host.isConnected()) {
        // SW restarted while playback was interrupted; preserve exact sentence progress as paused instead of phantom buffering.
        if (sess.sentences.length > 0 && !sess.isPreview) {
          await this.setSession({
            status: "paused",
            loadingPhase: null,
            hostConnected: false,
            isPreview: false,
            pausedByPreview: false,
            autoResumeAfterPreview: false,
            currentWord: null,
          });
        } else {
          await this.setSession({
            status: "idle",
            loadingPhase: null,
            hostConnected: false,
            isPreview: false,
            pausedByPreview: false,
            autoResumeAfterPreview: false,
            currentWord: null,
          });
        }
      }
    }
  }

  async _getVoicesCatalog() {
    if (Array.isArray(this._voicesCache) && this._voicesCache.length > 0) {
      return this._voicesCache;
    }
    try {
      const stored = await chrome.storage.local.get(VOICES_CATALOG_KEY);
      if (Array.isArray(stored[VOICES_CATALOG_KEY]) && stored[VOICES_CATALOG_KEY].length > 0) {
        this._voicesCache = stored[VOICES_CATALOG_KEY];
        return this._voicesCache;
      }
    } catch {}
    return null;
  }

  async _storeVoicesCatalog(voices) {
    if (!Array.isArray(voices) || voices.length === 0) return;
    this._voicesCache = voices;
    await chrome.storage.local.set({ [VOICES_CATALOG_KEY]: voices }).catch(() => {});
    const waiters = this._voicesWaiters.splice(0, this._voicesWaiters.length);
    for (const resolve of waiters) {
      try { resolve(voices); } catch {}
    }
  }

  async refreshVoices({ timeoutMs = 900 } = {}) {
    try {
      const waitPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          const idx = this._voicesWaiters.indexOf(done);
          if (idx >= 0) this._voicesWaiters.splice(idx, 1);
          resolve(null);
        }, timeoutMs);
        const done = (voices) => {
          clearTimeout(timer);
          resolve(voices);
        };
        this._voicesWaiters.push(done);
      });
      this._host.post({ type: "get_voices" });
      await waitPromise;
    } catch {}
    return this.getPublicState();
  }

  async getPublicState() {
    await this.ensureReconciled();
    const [prefs, sess, voices] = await Promise.all([getPrefs(), this.getSession(), this._getVoicesCatalog()]);
    const isReadingActive = sess.sentences?.length > 0 && sess.status !== "idle" && sess.status !== "stopped";
    return {
      ...sess,
      voiceId: isReadingActive ? sess.voiceId : prefs.voiceId || sess.voiceId,
      speed: sess.speed || prefs.speed,
      highlightEnabled: prefs.highlightEnabled !== false,
      autoScroll: prefs.autoScroll !== false,
      prefs,
      voices,
    };
  }

  async _dispatchSynthesis({
    sessionId,
    genId,
    voiceId,
    speed,
    text = null,
    sentences = null,
    startIndex = 0,
    startChunkIndex = 0,
    isPreview = false,
    resetOffscreen = true,
  }) {
    if (resetOffscreen) {
      const prefs = await getPrefs();
      const { created } = await this._offscreen.reset({
        sessionId,
        genId,
        volume: prefs.volume,
        onlyIfExists: true,
      });
      if (created) {
        await this.setSession((cur) => ({ offscreenRecreatedCount: cur.offscreenRecreatedCount + 1 }));
      }
    }

    this._host.post({
      type: isPreview ? "preview" : "synthesize",
      sessionId,
      genId,
      voiceId,
      speed,
      text,
      sentences,
      startIndex,
      startChunkIndex,
      enforceLookahead: true,
    });
  }

  async _dispatchWithErrorGuard(params) {
    try {
      await this._dispatchSynthesis(params);
    } catch (err) {
      const msg = String(err?.message || err || "Failed to start local speech synthesis");
      await this.setSession((cur) =>
        cur.genId === params.genId
          ? {
              status: "error",
              loadingPhase: null,
              hostConnected: this._host.isConnected(),
              error: msg,
            }
          : null
      );
    }
  }

  async startSpeech({ text, voiceId, speed, sourceTabId, sourceFrameId = null, sourceUrl = null }) {
    const prefs = await getPrefs();
    const raw = (text || "").trim();
    if (!raw) return this.getPublicState();

    const explicitVoice = voiceId || null;
    const chosenVoice = resolveVoiceForText({ explicitVoiceId: explicitVoice, text: raw, prefs });
    if (explicitVoice) {
      await recordVoiceChoice(explicitVoice);
    }
    const chosenSpeed = Number(speed ?? prefs.speed ?? 1.0);
    if (speed != null) {
      await savePrefs({ speed: chosenSpeed });
    }

    const prev = await this.getSession();
    const sessionId = crypto.randomUUID();
    const genId = prev.genId + 1;

    this._host.postIfConnected({ type: "cancel", genId });

    const next = await this.setSession({
      sessionId,
      genId,
      sourceTabId: sourceTabId ?? null,
      sourceFrameId: sourceFrameId ?? null,
      sourceUrl: sourceUrl ?? null,
      voiceId: chosenVoice,
      speed: chosenSpeed,
      status: "buffering",
      loadingPhase: this._host.isConnected() ? "synthesizing" : "starting_engine",
      sentences: [],
      currentSentenceIndex: 0,
      currentChunkIndex: 0,
      currentWord: null,
      isPreview: false,
      pausedByPreview: false,
      autoResumeAfterPreview: false,
      highlightEnabled: prefs.highlightEnabled !== false,
      autoScroll: prefs.autoScroll !== false,
      hostReconnectAttempts: 0,
      error: null,
    });

    await this._dispatchWithErrorGuard({
      sessionId,
      genId,
      voiceId: chosenVoice,
      speed: chosenSpeed,
      text: raw,
      startIndex: 0,
      startChunkIndex: 0,
      isPreview: false,
      resetOffscreen: true,
    });
    return next;
  }

  async previewVoice(voiceId) {
    const prefs = await getPrefs();
    const prev = await this.getSession();
    const chosenVoice = voiceId || prev.voiceId || prefs.voiceId || "af_heart";

    const wasActiveReading =
      !prev.isPreview &&
      (prev.status === "playing" || prev.status === "buffering") &&
      prev.sentences.length > 0;
    const hasPausedReading =
      (!prev.isPreview && prev.status === "paused" && prev.sentences.length > 0) ||
      Boolean(prev.pausedByPreview && prev.sentences.length > 0);
    const shouldAutoResume = wasActiveReading || prev.autoResumeAfterPreview;

    if (wasActiveReading) {
      await this.pauseSpeech();
    }

    const cur = await this.getSession();
    const genId = cur.genId + 1;
    const previewSessionId = crypto.randomUUID();

    this._host.postIfConnected({ type: "cancel", genId });

    const next = await this.setSession({
      genId,
      status: "buffering",
      loadingPhase: this._host.isConnected() ? "synthesizing" : "starting_engine",
      isPreview: true,
      pausedByPreview: wasActiveReading || hasPausedReading,
      autoResumeAfterPreview: shouldAutoResume,
      error: null,
    });

    await this._dispatchWithErrorGuard({
      sessionId: previewSessionId,
      genId,
      voiceId: chosenVoice,
      speed: 1.0,
      isPreview: true,
      resetOffscreen: true,
    });
    return next;
  }

  async _resumeReadingFromSavedPosition(cur, { resetOffscreen = true } = {}) {
    const genId = cur.genId + 1;
    const startIndex = Math.max(0, Math.min(cur.sentences.length - 1, cur.currentSentenceIndex || 0));
    const startChunkIndex = Math.max(0, cur.currentChunkIndex || 0);
    const sessionId = cur.sessionId || crypto.randomUUID();

    const next = await this.setSession({
      sessionId,
      genId,
      status: "buffering",
      loadingPhase: this._host.isConnected() ? "synthesizing" : "starting_engine",
      isPreview: false,
      pausedByPreview: false,
      autoResumeAfterPreview: false,
      error: null,
    });

    await this._dispatchWithErrorGuard({
      sessionId,
      genId,
      voiceId: cur.voiceId,
      speed: cur.speed,
      sentences: toSentenceTextList(cur.sentences),
      startIndex,
      startChunkIndex,
      isPreview: false,
      resetOffscreen,
    });
    return next;
  }

  async resumeAfterPreview(previewGenId) {
    const cur = await this.getSession();
    if (!cur.isPreview || cur.genId !== previewGenId || !cur.autoResumeAfterPreview || !cur.sentences.length) {
      return cur;
    }
    return this._resumeReadingFromSavedPosition(cur, { resetOffscreen: true });
  }

  async pauseSpeech() {
    const sess = await this.getSession();
    if (sess.status !== "playing" && sess.status !== "buffering") return sess;

    if (sess.isPreview) {
      const nextGen = sess.genId + 1;
      this._host.postIfConnected({ type: "cancel", genId: nextGen });
      await this._offscreen.stop();
      if (sess.pausedByPreview && sess.sentences.length > 0) {
        return this.setSession({
          genId: nextGen,
          status: "paused",
          loadingPhase: null,
          isPreview: false,
          pausedByPreview: false,
          autoResumeAfterPreview: false,
          currentWord: null,
        });
      }
      return this.setSession({
        genId: nextGen,
        status: "stopped",
        loadingPhase: null,
        isPreview: false,
        pausedByPreview: false,
        autoResumeAfterPreview: false,
        currentWord: null,
      });
    }

    this._host.postIfConnected({ type: "pause", genId: sess.genId });
    const offRes = await this._offscreen.pause();
    return this.setSession((cur) => ({
      status: "paused",
      loadingPhase: null,
      currentSentenceIndex: offRes?.pausedSentenceIndex ?? cur.currentSentenceIndex,
      currentChunkIndex: offRes?.pausedChunkIndex ?? cur.currentChunkIndex,
    }));
  }

  async resumeSpeech() {
    const sess = await this.getSession();
    if (!sess.sentences?.length) return sess;

    // Allow manual Resume even mid-preview or from a recoverable error!
    if (sess.isPreview) {
      this._host.postIfConnected({ type: "cancel", genId: sess.genId + 1 });
      return this._resumeReadingFromSavedPosition(sess, { resetOffscreen: true });
    }

    if (sess.status !== "paused" && sess.status !== "error" && sess.status !== "stopped") {
      return sess;
    }

    if (sess.status === "paused") {
      const { created, hasActiveAudio } = await this._offscreen.resume(sess.genId);
      if (created) {
        await this.setSession((cur) => ({ offscreenRecreatedCount: cur.offscreenRecreatedCount + 1 }));
      }
      if (hasActiveAudio) {
        this._host.postIfConnected({ type: "resume", genId: sess.genId });
        return this.setSession({
          status: "playing",
          loadingPhase: null,
          error: null,
        });
      }
    }

    return this._resumeReadingFromSavedPosition(sess, { resetOffscreen: true });
  }

  async stopSpeech() {
    const prev = await this.getSession();
    const genId = prev.genId + 1;
    this._host.postIfConnected({ type: "cancel", genId });
    await this._offscreen.stop();
    return this.setSession({
      status: "stopped",
      loadingPhase: null,
      genId,
      currentWord: null,
      isPreview: false,
      pausedByPreview: false,
      autoResumeAfterPreview: false,
      error: null,
    });
  }

  async stepSentence(delta) {
    const sess = await this.getSession();
    if (!sess.sentences?.length) return sess;
    return this.seekToSentence((sess.currentSentenceIndex || 0) + delta, sess);
  }

  async seekToSentence(rawIndex, existingSession = null) {
    const sess = existingSession || (await this.getSession());
    if (!sess.sentences?.length) return sess;
    const targetIdx = Math.max(0, Math.min(sess.sentences.length - 1, Math.round(Number(rawIndex) || 0)));
    const genId = sess.genId + 1;

    this._host.postIfConnected({ type: "cancel", genId });

    const next = await this.setSession({
      genId,
      navSeq: (sess.navSeq || 0) + 1,
      currentSentenceIndex: targetIdx,
      currentChunkIndex: 0,
      currentWord: null,
      status: "buffering",
      loadingPhase: this._host.isConnected() ? "synthesizing" : "starting_engine",
      isPreview: false,
      pausedByPreview: false,
      autoResumeAfterPreview: false,
      error: null,
    });

    await this._dispatchWithErrorGuard({
      sessionId: sess.sessionId || crypto.randomUUID(),
      genId,
      voiceId: sess.voiceId,
      speed: sess.speed,
      sentences: toSentenceTextList(sess.sentences),
      startIndex: targetIdx,
      startChunkIndex: 0,
      isPreview: false,
      resetOffscreen: true,
    });
    return next;
  }

  async applyRuntimeParamChange({ voiceId, speed }) {
    const sess = await this.getSession();
    const nextVoice = voiceId ?? sess.voiceId;
    const nextSpeed = speed != null ? Number(speed) : sess.speed;

    if (voiceId) {
      await recordVoiceChoice(voiceId);
    }
    if (speed != null) {
      await savePrefs({ speed: nextSpeed });
    }

    // Smart mid-speech switch: finish current sentence in old voice/speed while pre-synthesizing nextIdx onwards!
    if ((sess.status === "playing" || sess.status === "buffering") && sess.sentences.length > 0 && !sess.isPreview) {
      const genId = sess.genId + 1;

      if (sess.status === "playing") {
        const replaceRes = await this._offscreen.replaceFromSentence({
          sessionId: sess.sessionId,
          genId,
          totalSentences: sess.sentences.length,
        });
        if (replaceRes.created) {
          await this.setSession((cur) => ({ offscreenRecreatedCount: cur.offscreenRecreatedCount + 1 }));
        }

        if (replaceRes.mode === "finish_last") {
          // Currently speaking the last sentence; let it finish undisturbed, store new voice/speed cleanly.
          return this.setSession({ voiceId: nextVoice, speed: nextSpeed });
        }

        if (replaceRes.mode === "switched" && replaceRes.fromSentenceIndex < sess.sentences.length) {
          const next = await this.setSession({
            genId,
            voiceId: nextVoice,
            speed: nextSpeed,
            status: "playing",
            loadingPhase: null,
            currentSentenceIndex: replaceRes.keptSentenceIndex ?? sess.currentSentenceIndex,
          });
          await this._dispatchWithErrorGuard({
            sessionId: sess.sessionId,
            genId,
            voiceId: nextVoice,
            speed: nextSpeed,
            sentences: toSentenceTextList(sess.sentences),
            startIndex: replaceRes.fromSentenceIndex,
            startChunkIndex: 0,
            isPreview: false,
            resetOffscreen: false,
          });
          return next;
        }
      }

      // Still buffering chunk 0 or gap between sentences: restart cleanly from exact saved sentence/chunk progress!
      const resumeIdx = Math.max(0, Math.min(sess.sentences.length - 1, sess.currentSentenceIndex || 0));
      const resumeChunkIdx = Math.max(0, sess.currentChunkIndex || 0);
      this._host.postIfConnected({ type: "cancel", genId });

      const next = await this.setSession({
        genId,
        voiceId: nextVoice,
        speed: nextSpeed,
        status: "buffering",
        loadingPhase: this._host.isConnected() ? "synthesizing" : "starting_engine",
        currentWord: null,
      });

      await this._dispatchWithErrorGuard({
        sessionId: sess.sessionId || crypto.randomUUID(),
        genId,
        voiceId: nextVoice,
        speed: nextSpeed,
        sentences: toSentenceTextList(sess.sentences),
        startIndex: resumeIdx,
        startChunkIndex: resumeChunkIdx,
        isPreview: false,
        resetOffscreen: true,
      });
      return next;
    }

    if (sess.status === "paused" && !sess.isPreview && sess.sentences.length > 0) {
      const genId = sess.genId + 1;
      await this._offscreen.reset({ sessionId: sess.sessionId, genId }).catch(() => {});
      return this.setSession({ genId, voiceId: nextVoice, speed: nextSpeed });
    }

    return this.setSession({ voiceId: nextVoice, speed: nextSpeed });
  }

  async handleOffscreenAck(msg) {
    const sess = await this.getSession();
    if (msg.genId === sess.genId) {
      this._host.postIfConnected({ type: "chunk_ack", genId: msg.genId, seq: msg.seq });
    }
  }

  async handlePlaybackTick(msg) {
    const curSnap = await this.getSession();
    const isBoundaryChange =
      msg.sentenceIndex !== curSnap.currentSentenceIndex ||
      (msg.chunkIndex ?? 0) !== curSnap.currentChunkIndex;
    await this.setSession(
      (cur) => {
        if (msg.genId !== cur.genId || cur.status !== "playing" || cur.isPreview) return null;
        return {
          currentSentenceIndex: msg.sentenceIndex,
          currentChunkIndex: msg.chunkIndex ?? 0,
          currentWord: msg.word || null,
        };
      },
      { persist: isBoundaryChange ? "immediate" : "coalesce" }
    );
  }

  async handleAudioEnded(msg) {
    let shouldTriggerAutoResume = false;
    await this.setSession((cur) => {
      if (msg.genId !== cur.genId) return null;
      if (cur.isPreview) {
        if (cur.autoResumeAfterPreview && cur.sentences.length > 0) {
          shouldTriggerAutoResume = true;
          return null;
        }
        return {
          status: cur.pausedByPreview ? "paused" : "idle",
          loadingPhase: null,
          isPreview: false,
          pausedByPreview: false,
          autoResumeAfterPreview: false,
          currentWord: null,
        };
      }
      if (cur.status === "playing") {
        return { status: "idle", loadingPhase: null, currentWord: null };
      }
      return null;
    });

    if (shouldTriggerAutoResume) {
      await this.enqueueCommand(() => this.resumeAfterPreview(msg.genId));
    }
  }

  async handleOffscreenClosed() {
    if (await this._offscreen.exists()) return;
    const cur = await this.getSession();
    if (cur.status !== "playing") return;

    if (cur.isPreview) {
      if (this._streamDoneGenId === cur.genId) {
        await this.handleAudioEnded({ sessionId: cur.sessionId, genId: cur.genId });
      } else if (cur.pausedByPreview && cur.sentences.length > 0) {
        await this.setSession({
          status: "paused",
          loadingPhase: null,
          isPreview: false,
          pausedByPreview: false,
          autoResumeAfterPreview: false,
          currentWord: null,
        });
      }
      return;
    }

    if (this._streamDoneGenId === cur.genId) {
      await this.handleAudioEnded({ sessionId: cur.sessionId, genId: cur.genId });
    } else if (cur.sentences.length > 0) {
      await this.setSession({
        status: "paused",
        loadingPhase: null,
        currentWord: null,
      });
    }
  }

  async pingOffscreen() {
    return this._offscreen.pingOrCreate();
  }

  async getHostDiagnostics() {
    return {
      hostConnected: this._host.isConnected(),
      hostWasReady: this._host.wasReady(),
      offscreenExists: await this._offscreen.exists(),
    };
  }

  async _handleHostMessage(msg) {
    if (msg.type === "host_ready") {
      await this._storeVoicesCatalog(msg.voices);
      await this.setSession({ hostConnected: true });
      return;
    }
    if (msg.type === "voices") {
      await this._storeVoicesCatalog(msg.voices);
      const full = await this.getPublicState();
      this._broadcastState(full);
      return;
    }
    if (msg.type === "unloaded") {
      return;
    }
    if (msg.type === "worker_crashed") {
      await this._attemptWorkerCrashRecovery(msg);
      return;
    }

    const sess = await this.getSession();
    if (msg.genId != null && msg.genId !== sess.genId) {
      return;
    }

    if (msg.type === "status" && msg.status === "loading") {
      const phase = msg.phase || "loading_model";
      await this.setSession((cur) =>
        msg.genId === cur.genId && cur.status === "buffering"
          ? { loadingPhase: phase, error: null }
          : null
      );
    } else if (msg.type === "model_loaded") {
      await this.setSession((cur) =>
        msg.genId === cur.genId && cur.status === "buffering"
          ? { loadingPhase: "synthesizing" }
          : null
      );
    } else if (msg.type === "segmented") {
      await this.setSession((cur) =>
        msg.genId === cur.genId && !msg.isPreview && cur.sentences.length === 0
          ? { sentences: msg.sentences || [], loadingPhase: cur.status === "buffering" ? "synthesizing" : cur.loadingPhase }
          : null
      );
    } else if (msg.type === "audio_chunk") {
      const curNow = await this.getSession();
      if (msg.genId !== curNow.genId) return;

      const volumePref = (await getPrefs()).volume;
      const chunkResult = await this._offscreen.sendChunk({
        sessionId: msg.sessionId,
        genId: msg.genId,
        seq: msg.seq,
        sentenceIndex: msg.sentenceIndex,
        chunkIndex: msg.chunkIndex,
        totalChunks: msg.totalChunks,
        partIndex: msg.partIndex ?? 0,
        totalParts: msg.totalParts ?? 1,
        sampleRate: msg.sampleRate,
        volume: volumePref,
        isPreview: Boolean(msg.isPreview || curNow.isPreview),
        wordTimings: msg.wordTimings || [],
        pcm16B64: msg.pcm16B64,
      });

      await this.setSession((cur) => {
        if (msg.genId !== cur.genId) return null;
        const baseRec = chunkResult?.created ? cur.offscreenRecreatedCount + 1 : cur.offscreenRecreatedCount;
        if (cur.status !== "buffering") {
          return chunkResult?.created ? { offscreenRecreatedCount: baseRec } : null;
        }
        return cur.isPreview
          ? { status: "playing", loadingPhase: null, error: null, offscreenRecreatedCount: baseRec }
          : {
              status: "playing",
              loadingPhase: null,
              currentSentenceIndex: msg.sentenceIndex,
              currentChunkIndex: msg.chunkIndex ?? 0,
              error: null,
              offscreenRecreatedCount: baseRec,
            };
      });
    } else if (msg.type === "stream_done") {
      this._streamDoneGenId = msg.genId;
      const { delivered } = await this._offscreen.streamDone({ sessionId: msg.sessionId, genId: msg.genId });
      if (!delivered) {
        await this.handleAudioEnded({ sessionId: msg.sessionId, genId: msg.genId });
      }
    } else if (msg.type === "error") {
      await this.setSession((cur) =>
        msg.genId === cur.genId ? { status: "error", loadingPhase: null, error: msg.error } : null
      );
    }
  }

  async _handleHostMessageError(err, msg) {
    const sess = await this.getSession();
    if (msg?.genId != null && msg.genId !== sess.genId) return;
    if (sess.status === "buffering" || sess.status === "playing") {
      await this.setSession({
        status: "error",
        loadingPhase: null,
        error: String(err?.message || err || "Audio pipeline error"),
      });
    }
  }

  async _attemptWorkerCrashRecovery(msg) {
    const sess = await this.getSession();
    if (sess.status !== "buffering" && sess.status !== "playing") return;
    // If all audio for this stream already reached offscreen, let remaining buffered audio finish uninterrupted.
    if (sess.status === "playing" && this._streamDoneGenId === sess.genId) return;

    if ((sess.hostReconnectAttempts || 0) < 1 && !sess.isPreview && sess.sentences.length > 0) {
      await this.setSession({
        hostReconnectAttempts: (sess.hostReconnectAttempts || 0) + 1,
        loadingPhase: "starting_engine",
      });
      await this.enqueueCommand(async () => {
        const cur = await this.getSession();
        if (cur.status !== "buffering" && cur.status !== "playing") return;
        await this._resumeReadingFromSavedPosition(cur, { resetOffscreen: true });
      });
      return;
    }

    await this.setSession({
      status: "error",
      loadingPhase: null,
      error: `Inference worker exited unexpectedly (${msg.returncode}). Click Resume to retry.`,
    });
  }

  async _handleHostDisconnect({ message, fatal }) {
    const sess = await this.getSession();
    const isActive = sess.status === "buffering" || sess.status === "playing";
    if (!isActive) {
      await this.setSession({ hostConnected: false });
      return;
    }

    if (!fatal && (sess.hostReconnectAttempts || 0) < 1 && !sess.isPreview && sess.sentences.length > 0) {
      await this.setSession({
        hostConnected: false,
        hostReconnectAttempts: (sess.hostReconnectAttempts || 0) + 1,
        loadingPhase: "starting_engine",
      });
      await this.enqueueCommand(async () => {
        const cur = await this.getSession();
        if (cur.status !== "buffering" && cur.status !== "playing") return;
        await this._resumeReadingFromSavedPosition(cur, { resetOffscreen: true });
      });
      return;
    }

    await this.setSession({
      status: "error",
      loadingPhase: null,
      hostConnected: false,
      error: message,
    });
  }
}
