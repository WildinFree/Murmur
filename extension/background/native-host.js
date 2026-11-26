// Chrome Native Messaging lifecycle manager with serialized dispatch and crash classification.

import { HOST_NAME } from "../shared/constants.js";

export function classifyNativeError(rawMessage) {
  const msg = String(rawMessage || "Native host disconnected").trim();
  const lower = msg.toLowerCase();
  if (lower.includes("not found") || lower.includes("specified native messaging host")) {
    return {
      fatal: true,
      message: "Local Kokoro host is not registered. Run scripts/install_native_host.ps1 to enable speech.",
    };
  }
  if (lower.includes("access") && lower.includes("denied")) {
    return {
      fatal: true,
      message: "Chrome denied permission to launch the local speech host.",
    };
  }
  if (lower.includes("forbidden")) {
    return {
      fatal: true,
      message: "Extension ID is not authorized in com.murmur.tts native host manifest.",
    };
  }
  return {
    fatal: false,
    message: msg,
  };
}

export class NativeHostManager {
  constructor({ onMessage, onDisconnect, onMessageError }) {
    this._onMessage = onMessage;
    this._onDisconnect = onDisconnect;
    this._onMessageError = onMessageError;
    this._port = null;
    this._hostReady = false;
    this._msgQueue = Promise.resolve();
  }

  isConnected() {
    return this._port !== null;
  }

  wasReady() {
    return this._hostReady;
  }

  connect() {
    if (this._port) return this._port;
    let port;
    try {
      port = chrome.runtime.connectNative(HOST_NAME);
    } catch (err) {
      throw new Error(classifyNativeError(err?.message || err).message);
    }

    this._port = port;
    this._hostReady = false;

    port.onMessage.addListener((msg) => {
      if (msg?.type === "host_ready") {
        this._hostReady = true;
      }
      this._msgQueue = this._msgQueue
        .then(() => this._onMessage(msg))
        .catch((err) => {
          console.error("Host message handler error:", err);
          if (this._onMessageError) {
            return Promise.resolve(this._onMessageError(err, msg)).catch(() => {});
          }
        });
    });

    port.onDisconnect.addListener(() => {
      const rawErr = chrome.runtime.lastError?.message || "Native host disconnected";
      const readyBeforeDisconnect = this._hostReady;
      const isCurrent = this._port === port;
      if (isCurrent) {
        this._port = null;
        this._hostReady = false;
      }
      const classified = classifyNativeError(rawErr);
      this._msgQueue = this._msgQueue
        .then(() =>
          this._onDisconnect({
            rawError: rawErr,
            message: classified.message,
            fatal: classified.fatal || !readyBeforeDisconnect,
            readyBeforeDisconnect,
          })
        )
        .catch((err) => {
          console.error("Host disconnect handler error:", err);
        });
    });

    return port;
  }

  post(msg) {
    const port = this.connect();
    try {
      port.postMessage(msg);
      return true;
    } catch (err) {
      this._port = null;
      this._hostReady = false;
      throw new Error(classifyNativeError(err?.message || err).message);
    }
  }

  postIfConnected(msg) {
    if (!this._port) return false;
    try {
      this._port.postMessage(msg);
      return true;
    } catch {
      this._port = null;
      this._hostReady = false;
      return false;
    }
  }

  disconnect() {
    if (!this._port) return;
    try {
      this._port.disconnect();
    } catch {}
    this._port = null;
    this._hostReady = false;
  }
}
