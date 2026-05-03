"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { GenAILiveClient } from "./genai-live-client";
import { AudioStreamer } from "./audio-streamer";
import { audioContext } from "./utils";
import type { LiveServerContent, Modality } from "@google/genai";

// Battle-tested in google-gemini/live-api-web-console reference repo.
// If you have access to native-audio preview models, swap to:
//   "models/gemini-2.5-flash-preview-native-audio-dialog"
const LIVE_MODEL = "models/gemini-2.0-flash-exp";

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
      setError("NEXT_PUBLIC_GEMINI_API_KEY is empty — env var did not reach the build");
      setState("error");
      return;
    }
    if (!clientRef.current) {
      setError("client not initialised");
      setState("error");
      return;
    }
    setState("connecting");
    setError(null);
    try {
      const ctx = await audioContext({ id: "live-out" });
      if (!streamerRef.current) streamerRef.current = new AudioStreamer(ctx);
      await streamerRef.current.resume();
    } catch (e) {
      console.warn("audio prewarm failed", e);
    }
    try {
      const ok = await clientRef.current.connect(LIVE_MODEL, {
        responseModalities: ["TEXT"] as Modality[],
        systemInstruction: { parts: [{ text: opts.systemInstruction }] },
      });
      if (!ok) {
        setError(`connect() returned false — model "${LIVE_MODEL}" may not be available`);
        setState("error");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Gemini Live connect failed:", e);
      setError(msg);
      setState("error");
    }
  }, [opts.apiKey, opts.systemInstruction, opts.voice]);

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
