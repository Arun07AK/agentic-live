"use client";

// Vision agent. Sends a webcam frame to the server every VISION_INTERVAL_MS and
// gets back commentary text.
// Replaces Live API for environments where bidi streaming is gated/broken.

import { useEffect, useRef, useState, useCallback } from "react";
import { runVisionAgent } from "@/lib/agents/client";
import type { Mode, Persona } from "@/lib/agents/prompts";

// Paid tier: 2000 req/min on Flash. 3s cadence = 20/min — comfortable.
const VISION_INTERVAL_MS = 3000;

export type VisionPollState = "idle" | "running" | "error";

export type VisionPollOptions = {
  persona: Persona;
  mode: Mode;
  getFrame: () => string | null; // returns base64 JPEG (no data prefix) or null
  onCommentary: (text: string) => void;
  onError?: (msg: string) => void;
};

export function useVisionPoll(opts: VisionPollOptions) {
  const [state, setState] = useState<VisionPollState>("idle");
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // optsRef so the interval always sees latest callbacks/persona without restart
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const tick = useCallback(async () => {
    if (inflightRef.current) return;
    const frame = optsRef.current.getFrame();
    if (!frame) return;

    const run = timerRef.current; // changes when the poll is stopped
    inflightRef.current = true;
    try {
      const { persona, mode } = optsRef.current;
      const text = await runVisionAgent(persona, mode, frame);
      if (text && timerRef.current === run) optsRef.current.onCommentary(text);
    } catch (e) {
      if (timerRef.current !== run) return;
      // The server already words its errors for people. A TypeError is the browser failing to reach it.
      const msg = e instanceof TypeError ? "Network error" : e instanceof Error ? e.message : String(e);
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
    timerRef.current = setInterval(tick, VISION_INTERVAL_MS);
    tick(); // the first one now, not after the interval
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
