// Event-driven lifecycle signal so background detects if Chrome tears down this offscreen doc unexpectedly.
try {
  chrome.runtime.connect({ name: "offscreen-lifecycle" });
} catch {}

// Direct Web Audio gapless playback scheduler, audio clock emitter, smart mid-sentence replacement, and buffer backpressure.
// Connects AudioBufferSourceNode directly to audioCtx.destination (no MediaSession/<audio> sink).

const SAMPLE_RATE = 24000;
const BUFFER_TARGET_SEC = 8.0;
const CLOCK_INTERVAL_MS = 80;

let audioCtx = null;
let gainNode = null;
let currentVolume = 1.0;
let activeSessionId = null;
let activeGenId = 0;
let activeSources = new Set();
let scheduledEntries = [];
let pendingParts = new Map();
let nextStartTime = 0;
let isPaused = false;
let streamDone = false;
let clockTimer = null;
let idleSuspendTimer = null;
let lastEmittedSentence = -1;
let lastEmittedChunk = -1;
let lastEmittedWordKey = "";

function clearIdleSuspend() {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

function scheduleIdleSuspend(delayMs = 1500) {
  clearIdleSuspend();
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    if (audioCtx && audioCtx.state === "running" && activeSources.size === 0 && !isPaused) {
      audioCtx.suspend().catch(() => {});
    }
  }, delayMs);
}

function clampVolume(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : currentVolume;
}

function ensureAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
    gainNode = audioCtx.createGain();
    gainNode.gain.value = currentVolume;
    gainNode.connect(audioCtx.destination);
  }
}

function applyVolume(raw) {
  currentVolume = clampVolume(raw);
  if (audioCtx && gainNode) {
    gainNode.gain.setTargetAtTime(currentVolume, audioCtx.currentTime, 0.015);
  }
}

async function safeResumeAudioContext(timeoutMs = 1000) {
  clearIdleSuspend();
  if (!audioCtx || audioCtx.state === "running") return;
  try {
    await Promise.race([
      audioCtx.resume().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {}
}

function decodeBase64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function pcm16BytesToFloat32(bytes) {
  const sampleCount = bytes.byteLength >> 1;
  const samples = new Float32Array(sampleCount);
  const invScale = 1.0 / 32768.0;
  if (bytes.byteOffset % 2 === 0) {
    const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = pcm16[i] * invScale;
    }
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = view.getInt16(i * 2, true) * invScale;
    }
  }
  return samples;
}

function stopClockTimer() {
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
}

function startClockTimer() {
  if (clockTimer !== null) return;
  clockTimer = setInterval(tickClock, CLOCK_INTERVAL_MS);
}

function pruneFinishedEntries(now) {
  while (scheduledEntries.length > 0 && scheduledEntries[0].endCtxTime <= now - 0.05) {
    scheduledEntries.shift();
  }
}

function findCurrentEntry(now) {
  return (
    scheduledEntries.find(
      (e) => (e.genId === activeGenId || e.keepDuringTransition) && e.startCtxTime <= now && now < e.endCtxTime
    ) ||
    scheduledEntries.find(
      (e) => (e.genId === activeGenId || e.keepDuringTransition) && e.endCtxTime > now
    ) ||
    null
  );
}

function maybeAckChunks() {
  if (!audioCtx || isPaused) return;
  const now = audioCtx.currentTime;
  const bufferedAhead = Math.max(0, nextStartTime - now);

  let unstartedAcked = 0;
  for (const entry of scheduledEntries) {
    if (entry.genId !== activeGenId) continue;
    if (entry.startCtxTime > now && entry.acked) {
      unstartedAcked += 1;
    }
  }

  for (const entry of scheduledEntries) {
    if (entry.genId !== activeGenId || entry.acked) continue;
    const hasStarted = now >= entry.startCtxTime;
    const roomInBuffer = bufferedAhead < BUFFER_TARGET_SEC && unstartedAcked < 2;
    if (hasStarted || roomInBuffer) {
      entry.acked = true;
      if (!hasStarted) unstartedAcked += 1;
      chrome.runtime.sendMessage({
        target: "background",
        type: "OFFSCREEN_ACK",
        genId: entry.genId,
        seq: entry.seq,
      }).catch(() => {});
    }
  }
}

function tickClock() {
  if (!audioCtx || isPaused) return;
  if (audioCtx.state === "suspended" && activeSources.size > 0) {
    audioCtx.resume().catch(() => {});
  }
  const now = audioCtx.currentTime;

  pruneFinishedEntries(now);
  maybeAckChunks();

  const active = scheduledEntries.find(
    (e) => (e.genId === activeGenId || e.keepDuringTransition) && e.startCtxTime <= now && now < e.endCtxTime
  );
  if (!active || active.isPreview) return;

  const elapsedInChunk = Math.max(0, now - active.startCtxTime);
  let activeWord = null;
  const timings = active.wordTimings;
  if (Array.isArray(timings) && timings.length > 0) {
    let idx = active.wordCursor || 0;
    if (idx >= timings.length) idx = timings.length - 1;
    while (idx > 0 && timings[idx].startSec > elapsedInChunk) idx -= 1;
    while (idx < timings.length && timings[idx].endSec <= elapsedInChunk) idx += 1;
    if (idx < timings.length && elapsedInChunk >= timings[idx].startSec && elapsedInChunk < timings[idx].endSec) {
      activeWord = timings[idx];
    } else if (idx > 0 && idx < timings.length) {
      // Hold previous word across tiny inter-word pauses (<140ms) to avoid visible flicker.
      const prevW = timings[idx - 1];
      const nextW = timings[idx];
      if (elapsedInChunk - prevW.endSec < 0.14 && nextW.startSec - prevW.endSec < 0.25) {
        activeWord = prevW;
      }
    } else if (idx === timings.length && timings.length > 0) {
      const lastW = timings[timings.length - 1];
      if (elapsedInChunk - lastW.endSec < 0.14) {
        activeWord = lastW;
      }
    }
    active.wordCursor = idx;
  }

  const wordKey = activeWord ? `${activeWord.charStart}:${activeWord.charEnd}` : "";
  const cIdx = active.chunkIndex ?? 0;
  if (active.sentenceIndex !== lastEmittedSentence || cIdx !== lastEmittedChunk || wordKey !== lastEmittedWordKey) {
    lastEmittedSentence = active.sentenceIndex;
    lastEmittedChunk = cIdx;
    lastEmittedWordKey = wordKey;
    chrome.runtime.sendMessage({
      target: "background",
      type: "PLAYBACK_TICK",
      sessionId: activeSessionId,
      genId: activeGenId,
      sentenceIndex: active.sentenceIndex,
      chunkIndex: cIdx,
      elapsedInChunk: Number(elapsedInChunk.toFixed(3)),
      word: activeWord,
    }).catch(() => {});
  }
}

function stopPlayback(notifyDone = false) {
  stopClockTimer();
  for (const src of activeSources) {
    try {
      src.onended = null;
      src.stop();
      src.disconnect();
    } catch {}
  }
  activeSources.clear();
  scheduledEntries = [];
  pendingParts.clear();
  nextStartTime = 0;
  streamDone = false;
  isPaused = false;
  lastEmittedSentence = -1;
  lastEmittedChunk = -1;
  lastEmittedWordKey = "";

  if (audioCtx && audioCtx.state === "running") {
    scheduleIdleSuspend(1500);
  }
  if (notifyDone) {
    chrome.runtime.sendMessage({
      target: "background",
      type: "AUDIO_ENDED",
      sessionId: activeSessionId,
      genId: activeGenId,
    }).catch(() => {});
  }
}

async function replaceFromSentence(msg) {
  if (!audioCtx || activeSources.size === 0 || scheduledEntries.length === 0) {
    stopPlayback(false);
    activeSessionId = msg.sessionId ?? null;
    activeGenId = msg.genId ?? 0;
    streamDone = false;
    return { mode: "restart", keptSentenceIndex: null, fromSentenceIndex: null };
  }

  const now = audioCtx.currentTime;
  pruneFinishedEntries(now);

  const current = findCurrentEntry(now);
  if (!current) {
    stopPlayback(false);
    activeSessionId = msg.sessionId ?? null;
    activeGenId = msg.genId ?? 0;
    streamDone = false;
    return { mode: "restart", keptSentenceIndex: null, fromSentenceIndex: null };
  }

  const keepSentenceIndex = current.sentenceIndex;
  const fromSentenceIndex = keepSentenceIndex + 1;
  const totalSentences = msg.totalSentences ?? Infinity;

  if (fromSentenceIndex >= totalSentences) {
    // Already reading the very last sentence; let it complete naturally in the current voice/speed.
    return { mode: "finish_last", keptSentenceIndex: keepSentenceIndex, fromSentenceIndex };
  }

  const kept = [];
  let maxKeptEnd = now;
  for (const entry of scheduledEntries) {
    if (entry.sentenceIndex < fromSentenceIndex && entry.endCtxTime > now) {
      entry.keepDuringTransition = true;
      kept.push(entry);
      if (entry.endCtxTime > maxKeptEnd) {
        maxKeptEnd = entry.endCtxTime;
      }
    } else {
      try {
        entry.source.onended = null;
        entry.source.stop();
        entry.source.disconnect();
      } catch {}
      activeSources.delete(entry.source);
    }
  }

  scheduledEntries = kept;
  pendingParts.clear();
  nextStartTime = maxKeptEnd > now ? maxKeptEnd : now + 0.015;
  activeSessionId = msg.sessionId ?? activeSessionId;
  activeGenId = msg.genId ?? activeGenId;
  streamDone = false;
  isPaused = false;
  await safeResumeAudioContext();
  startClockTimer();

  return {
    mode: "switched",
    keptSentenceIndex: keepSentenceIndex,
    fromSentenceIndex,
  };
}

function assembleChunkBytes(msg) {
  const bytes = decodeBase64ToBytes(msg.pcm16B64);
  const partTimings = Array.isArray(msg.wordTimings)
    ? msg.wordTimings.filter((w) => w && w.charEnd > w.charStart)
    : [];
  const totalParts = msg.totalParts || 1;
  if (totalParts <= 1) {
    return { pcmBytes: bytes, wordTimings: partTimings };
  }

  const key = `${msg.genId}:${msg.seq}`;
  let slot = pendingParts.get(key);
  if (!slot) {
    slot = { total: totalParts, parts: new Array(totalParts), received: 0, wordTimings: [] };
    pendingParts.set(key, slot);
  }
  if (partTimings.length > 0) {
    slot.wordTimings = partTimings;
  }
  if (!slot.parts[msg.partIndex]) {
    slot.parts[msg.partIndex] = bytes;
    slot.received += 1;
  }
  if (slot.received < slot.total) return null;

  pendingParts.delete(key);
  const totalBytes = slot.parts.reduce((acc, p) => acc + p.byteLength, 0);
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of slot.parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return { pcmBytes: merged, wordTimings: slot.wordTimings };
}

async function startOrEnqueueChunk(msg) {
  if (msg.genId !== activeGenId) return;

  const assembled = assembleChunkBytes(msg);
  if (!assembled || !assembled.pcmBytes || assembled.pcmBytes.byteLength < 2) return;
  const pcmBytes = assembled.pcmBytes;
  const chunkWordTimings = assembled.wordTimings;

  ensureAudioContext();
  if (audioCtx.state === "suspended" && !isPaused) {
    await safeResumeAudioContext();
  }
  if (msg.genId !== activeGenId) return;

  const floatSamples = pcm16BytesToFloat32(pcmBytes);
  const buffer = audioCtx.createBuffer(1, floatSamples.length, msg.sampleRate || SAMPLE_RATE);
  buffer.copyToChannel(floatSamples, 0);

  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(gainNode || audioCtx.destination);

  const now = audioCtx.currentTime;
  if (nextStartTime < now) {
    nextStartTime = now + 0.015;
  }
  const startCtxTime = nextStartTime;
  const endCtxTime = startCtxTime + buffer.duration;
  src.start(startCtxTime);
  nextStartTime = endCtxTime;
  activeSources.add(src);

  const entry = {
    genId: msg.genId,
    seq: msg.seq ?? 0,
    sentenceIndex: msg.sentenceIndex ?? 0,
    chunkIndex: msg.chunkIndex ?? 0,
    totalChunks: msg.totalChunks ?? 1,
    isPreview: Boolean(msg.isPreview),
    keepDuringTransition: false,
    startCtxTime,
    endCtxTime,
    durationSec: buffer.duration,
    wordTimings: chunkWordTimings,
    wordCursor: 0,
    source: src,
    acked: false,
  };
  scheduledEntries.push(entry);

  if (!isPaused) {
    startClockTimer();
    tickClock();
  }

  const genAtSchedule = msg.genId;
  src.onended = () => {
    activeSources.delete(src);
    entry.source = null;
    if (scheduledEntries.length > 8) {
      pruneFinishedEntries(audioCtx?.currentTime ?? 0);
    }
    if (genAtSchedule !== activeGenId && !entry.keepDuringTransition) return;
    if (activeSources.size === 0 && streamDone && !isPaused) {
      stopPlayback(true);
    }
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;

  (async () => {
    switch (msg.type) {
      case "OFFSCREEN_PING":
        sendResponse({
          ok: true,
          ctxState: audioCtx?.state || "uninitialized",
          activeGenId,
          activeSessionId,
          activeSources: activeSources.size,
          streamDone,
          isPaused,
          volume: currentVolume,
          bufferedSec: audioCtx ? Number(Math.max(0, nextStartTime - audioCtx.currentTime).toFixed(2)) : 0,
        });
        return;
      case "OFFSCREEN_RESET":
        clearIdleSuspend();
        stopPlayback(false);
        clearIdleSuspend();
        activeSessionId = msg.sessionId ?? null;
        activeGenId = msg.genId ?? 0;
        streamDone = false;
        if (msg.volume != null) applyVolume(msg.volume);
        sendResponse({ ok: true });
        return;
      case "OFFSCREEN_SET_VOLUME":
        applyVolume(msg.volume);
        sendResponse({ ok: true, volume: currentVolume });
        return;
      case "OFFSCREEN_REPLACE_FROM_SENTENCE":
        sendResponse({ ok: true, ...(await replaceFromSentence(msg)) });
        return;
      case "OFFSCREEN_CHUNK":
        await startOrEnqueueChunk(msg);
        sendResponse({ ok: true });
        return;
      case "OFFSCREEN_STREAM_DONE":
        if (msg.genId === activeGenId && (msg.sessionId == null || msg.sessionId === activeSessionId)) {
          streamDone = true;
          if (activeSources.size === 0 && !isPaused) {
            stopPlayback(true);
          }
        }
        sendResponse({ ok: true });
        return;
      case "OFFSCREEN_PAUSE": {
        isPaused = true;
        clearIdleSuspend();
        stopClockTimer();
        let pausedSentence = lastEmittedSentence >= 0 ? lastEmittedSentence : null;
        let pausedChunk = lastEmittedChunk >= 0 ? lastEmittedChunk : 0;
        if (audioCtx) {
          const now = audioCtx.currentTime;
          const active = findCurrentEntry(now);
          if (active && !active.isPreview) {
            pausedSentence = active.sentenceIndex;
            pausedChunk = active.chunkIndex ?? 0;
          }
          if (audioCtx.state === "running") await audioCtx.suspend().catch(() => {});
        }
        sendResponse({ ok: true, pausedSentenceIndex: pausedSentence, pausedChunkIndex: pausedChunk });
        return;
      }
      case "OFFSCREEN_RESUME":
        clearIdleSuspend();
        isPaused = false;
        if (activeSources.size > 0 && msg.genId === activeGenId) {
          if (audioCtx && audioCtx.state === "suspended") await safeResumeAudioContext();
          startClockTimer();
          tickClock();
          sendResponse({ ok: true, hasActiveAudio: true });
        } else {
          sendResponse({ ok: true, hasActiveAudio: false });
        }
        return;
      case "OFFSCREEN_STOP":
        stopPlayback(false);
        activeSessionId = null;
        sendResponse({ ok: true });
        return;
    }
  })().catch((err) => {
    console.error("Offscreen error:", err);
    sendResponse({ ok: false, error: String(err) });
  });

  return true;
});
