"use client";

import { useEffect, useRef, useState, useCallback } from "react";

export type AudioCaptureState = "idle" | "recording" | "error";

export type UseAudioCaptureResult = {
  state: AudioCaptureState;
  error: string | null;
  start: (onChunk: (base64: string, mimeType: string) => void) => Promise<void>;
  stop: () => void;
};

const CHUNK_INTERVAL_MS = 6000;

/**
 * Captures microphone audio in rolling chunks. Each chunk fires the callback
 * with a base64 string + MIME type — ready for inlineData on Gemini.
 *
 * Uses MediaRecorder; reopens after each chunk so we get clean independent blobs.
 * On iOS Safari the supported MIME is usually audio/mp4; elsewhere audio/webm.
 */
export function useAudioCapture(): UseAudioCaptureResult {
  const [state, setState] = useState<AudioCaptureState>("idle");
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const callbackRef = useRef<((b64: string, mime: string) => void) | null>(null);
  const stoppingRef = useRef(false);
  const attemptRef = useRef(0); // goes up at each start and stop

  const pickMime = (): string => {
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4;codecs=mp4a.40.2",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg",
    ];
    for (const m of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) {
        return m;
      }
    }
    return "audio/webm";
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        // strip "data:audio/webm;base64,"
        const idx = result.indexOf(",");
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

  const startRecorderCycle = useCallback((mimeType: string) => {
    const stream = streamRef.current;
    if (!stream || stoppingRef.current) return;
    chunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType });
    } catch {
      recorder = new MediaRecorder(stream);
    }
    recorderRef.current = recorder;
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, { type: mimeType });
      chunksRef.current = [];
      if (blob.size > 1024 && callbackRef.current) {
        try {
          const b64 = await blobToBase64(blob);
          // Strip codec hint, send Gemini the base MIME
          const baseMime = mimeType.split(";")[0];
          callbackRef.current(b64, baseMime);
        } catch (e) {
          console.warn("audio chunk encode failed", e);
        }
      }
      // Loop: kick off the next chunk immediately
      if (!stoppingRef.current) startRecorderCycle(mimeType);
    };
    recorder.start();
    setTimeout(() => {
      if (recorder.state === "recording") recorder.stop();
    }, CHUNK_INTERVAL_MS);
  }, []);

  const start = useCallback(async (onChunk: (b64: string, mime: string) => void) => {
    const attempt = ++attemptRef.current;
    callbackRef.current = onChunk;
    stoppingRef.current = false;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (attemptRef.current !== attempt) {
        // Stop was pressed while the browser was still asking for the microphone.
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mime = pickMime();
      setState("recording");
      startRecorderCycle(mime);
    } catch (e) {
      if (attemptRef.current !== attempt) return;
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setState("error");
    }
  }, [startRecorderCycle]);

  const stop = useCallback(() => {
    attemptRef.current++;
    stoppingRef.current = true;
    callbackRef.current = null;
    try {
      recorderRef.current?.stop();
    } catch {}
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setState("idle");
  }, []);

  useEffect(() => () => stop(), [stop]);

  return { state, error, start, stop };
}
