"use client";

// Vision agent over plain REST (gemini-2.5-flash). Polls webcam frames every
// VISION_INTERVAL_MS, sends frame + system prompt, gets back commentary text.
// Replaces Live API for environments where bidi streaming is gated/broken.

import { useEffect, useRef, useState, useCallback } from "react";
import { GoogleGenAI } from "@google/genai";

const VISION_MODEL = "gemini-2.5-flash";
// Free tier ~10 req/min total. Vision @ 8s = 7.5/min leaves headroom for
// Director (~3/min) + Stat (1/min during play). Translator runs on-demand only.
const VISION_INTERVAL_MS = 8000;

export type VisionPollState = "idle" | "running" | "error";

export type VisionPollOptions = {
  apiKey: string;
  systemInstruction: string;
  getFrame: () => string | null; // returns base64 JPEG (no data prefix) or null
  onCommentary: (text: string) => void;
  onError?: (msg: string) => void;
};

export function useVisionPoll(opts: VisionPollOptions) {
  const [state, setState] = useState<VisionPollState>("idle");
  const [error, setError] = useState<string | null>(null);
  const aiRef = useRef<GoogleGenAI | null>(null);
  const inflightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // optsRef so the interval always sees latest callbacks/prompt without restart
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    if (!opts.apiKey) return;
    aiRef.current = new GoogleGenAI({ apiKey: opts.apiKey });
  }, [opts.apiKey]);

  const tick = useCallback(async () => {
    if (inflightRef.current) return;
    const ai = aiRef.current;
    if (!ai) return;
    const frame = optsRef.current.getFrame();
    if (!frame) return;

    inflightRef.current = true;
    try {
      const result = await ai.models.generateContent({
        model: VISION_MODEL,
        config: {
          systemInstruction: optsRef.current.systemInstruction,
          temperature: 0.9,
        },
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/jpeg", data: frame } },
              { text: "What just happened? One short Hinglish line, max 12 words. If nothing notable, reply with exactly: SILENCE" },
            ],
          },
        ],
      });
      const text = (result.text ?? "").trim();
      if (text && text !== "SILENCE" && !/^silence/i.test(text)) {
        optsRef.current.onCommentary(text);
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      // Pretty-print common failures
      let msg = raw;
      if (raw.includes('"code":429') || raw.includes("RESOURCE_EXHAUSTED")) {
        msg = "Rate limit — slowing down (free tier ~10 req/min)";
      } else if (raw.includes('"code":400') || raw.includes("INVALID_ARGUMENT")) {
        msg = "Bad request to Gemini — check API key";
      } else if (raw.includes("network") || raw.includes("fetch")) {
        msg = "Network error";
      }
      console.error("vision poll error:", e);
      setError(msg);
      optsRef.current.onError?.(msg);
    } finally {
      inflightRef.current = false;
    }
  }, []);

  const start = useCallback(() => {
    if (timerRef.current) return;
    setError(null);
    setState("running");
    // Fire immediately, then on interval
    tick();
    timerRef.current = setInterval(tick, VISION_INTERVAL_MS);
  }, [tick]);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setState("idle");
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  return { state, error, start, stop };
}
