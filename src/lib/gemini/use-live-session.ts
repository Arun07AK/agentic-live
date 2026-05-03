"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { GenAILiveClient } from "./genai-live-client";
import { AudioStreamer } from "./audio-streamer";
import { audioContext } from "./utils";
import type { LiveServerContent, Modality } from "@google/genai";

// Live-API models the @google/genai SDK supports (mined from node_modules).
// Try them in order; first that connects within CONNECT_TIMEOUT_MS wins.
const LIVE_MODEL_CANDIDATES = [
  "gemini-live-2.5-flash-preview",
  "gemini-2.0-flash-live-preview-04-09",
];
const CONNECT_TIMEOUT_MS = 8000;

export type LiveSessionState = "idle" | "connecting" | "connected" | "error";

export type LiveSessionOptions = {
  apiKey: string;
  systemInstruction: string;
  voice?: string; // Puck, Kore, Aoede, Charon, Fenrir
  onTranscript?: (text: string, turnComplete: boolean) => void;
  onError?: (err: Error) => void;
};

export function useLiveSession(opts: LiveSessionOptions) {
  const clientRef = useRef<GenAILiveClient | null>(null);
  const streamerRef = useRef<AudioStreamer | null>(null);
  const [state, setState] = useState<LiveSessionState>("idle");
  const [error, setError] = useState<string | null>(null);
  const transcriptBufferRef = useRef("");

  // Build / rebuild client when opts change
  useEffect(() => {
    if (!opts.apiKey) return;
    const client = new GenAILiveClient({ apiKey: opts.apiKey });
    clientRef.current = client;

    client.on("open", () => setState("connected"));
    client.on("close", () => setState("idle"));
    client.on("error", (e) => {
      setError(String(e));
      setState("error");
      opts.onError?.(new Error(String(e)));
    });

    client.on("audio", async (data: ArrayBuffer) => {
      if (!streamerRef.current) {
        const ctx = await audioContext({ id: "live-out" });
        streamerRef.current = new AudioStreamer(ctx);
      }
      streamerRef.current.addPCM16(new Uint8Array(data));
    });

    client.on("content", (content: LiveServerContent) => {
      // Two paths: direct outputTranscription (native-audio models) OR text parts in modelTurn.
      const fromTranscription = (content as unknown as { outputTranscription?: { text?: string } })
        ?.outputTranscription?.text;
      const fromTextParts = content?.modelTurn?.parts
        ?.map((p) => p.text ?? "")
        .filter(Boolean)
        .join("");
      const chunk = fromTranscription || fromTextParts;
      if (chunk) {
        transcriptBufferRef.current += chunk;
        opts.onTranscript?.(transcriptBufferRef.current, false);
      }
    });

    client.on("turncomplete", () => {
      const final = transcriptBufferRef.current.trim();
      if (final) opts.onTranscript?.(final, true);
      transcriptBufferRef.current = "";
    });

    return () => {
      client.disconnect();
      clientRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.apiKey]);

  const connect = useCallback(async () => {
    if (!opts.apiKey) {
      setError("API key missing in build");
      setState("error");
      return;
    }
    const client = clientRef.current;
    if (!client) {
      setError("client not initialised");
      setState("error");
      return;
    }
    setState("connecting");
    setError(null);

    // Pre-warm AudioContext from this user-gesture click.
    try {
      const ctx = await audioContext({ id: "live-out" });
      if (!streamerRef.current) streamerRef.current = new AudioStreamer(ctx);
      await streamerRef.current.resume();
    } catch (e) {
      console.warn("audio prewarm failed", e);
    }

    // Wait for the actual `open` event (or a timeout/failure), per model candidate.
    const tryModel = (model: string) =>
      new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        let settled = false;
        const onOpen = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ ok: true });
        };
        const onClose = (e: CloseEvent) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ ok: false, reason: `closed: ${e?.reason || "no reason"}` });
        };
        const onErr = (e: ErrorEvent) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ ok: false, reason: `err: ${e?.message || String(e)}` });
        };
        const cleanup = () => {
          client.off("open", onOpen);
          client.off("close", onClose);
          client.off("error", onErr);
        };
        client.on("open", onOpen);
        client.on("close", onClose);
        client.on("error", onErr);

        client
          .connect(model, {
            responseModalities: ["TEXT"] as Modality[],
            systemInstruction: { parts: [{ text: opts.systemInstruction }] },
          })
          .then((ok) => {
            if (!ok && !settled) {
              settled = true;
              cleanup();
              resolve({ ok: false, reason: "connect() returned false" });
            }
          })
          .catch((e) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve({ ok: false, reason: e?.message || String(e) });
          });

        setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            client.disconnect();
          } catch {}
          resolve({ ok: false, reason: `timeout after ${CONNECT_TIMEOUT_MS}ms` });
        }, CONNECT_TIMEOUT_MS);
      });

    let lastReason = "";
    for (const model of LIVE_MODEL_CANDIDATES) {
      try { client.disconnect(); } catch {}
      const result = await tryModel(model);
      if (result.ok) {
        console.info("Live connected on model:", model);
        setState("connected");
        return;
      }
      lastReason = `${model.split("/").pop()}: ${result.reason}`;
      console.warn("Live model failed", lastReason);
    }
    setError(lastReason || "all model candidates failed");
    setState("error");
  }, [opts.apiKey, opts.systemInstruction]);

  const disconnect = useCallback(() => {
    clientRef.current?.disconnect();
    streamerRef.current?.stop();
  }, []);

  /** Send a webcam JPEG frame (base64 string, no data: prefix). */
  const sendFrame = useCallback((base64Jpeg: string) => {
    if (!clientRef.current || clientRef.current.status !== "connected") return;
    clientRef.current.sendRealtimeInput([
      { mimeType: "image/jpeg", data: base64Jpeg },
    ]);
  }, []);

  return { state, error, connect, disconnect, sendFrame };
}
