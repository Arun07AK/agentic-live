"use client";

import { useState, useEffect, useCallback } from "react";

export type FacingMode = "user" | "environment";

export type UseCameraResult = {
  type: "camera";
  stream: MediaStream | null;
  isStreaming: boolean;
  facing: FacingMode;
  start: (facing?: FacingMode) => Promise<MediaStream | null>;
  stop: () => void;
  flip: () => Promise<void>;
};

/**
 * Camera hook with facingMode support — back camera ("environment") on phones,
 * front camera ("user") as fallback. Asks for the highest reasonable resolution.
 */
export function useCamera(): UseCameraResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [facing, setFacing] = useState<FacingMode>("environment");

  useEffect(() => {
    if (!stream) return;
    const ended = () => {
      setIsStreaming(false);
      setStream(null);
    };
    stream.getTracks().forEach((t) => t.addEventListener("ended", ended));
    return () => {
      stream.getTracks().forEach((t) => t.removeEventListener("ended", ended));
    };
  }, [stream]);

  const start = useCallback(async (f: FacingMode = "environment") => {
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: f },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    };
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      setStream(mediaStream);
      setIsStreaming(true);
      setFacing(f);
      return mediaStream;
    } catch (e) {
      // Fallback: any video device (some laptops reject facingMode)
      console.warn("camera: facingMode failed, falling back to plain video", e);
      const mediaStream = await navigator.mediaDevices.getUserMedia({ video: true });
      setStream(mediaStream);
      setIsStreaming(true);
      return mediaStream;
    }
  }, []);

  const stop = useCallback(() => {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      setStream(null);
      setIsStreaming(false);
    }
  }, [stream]);

  const flip = useCallback(async () => {
    const next: FacingMode = facing === "environment" ? "user" : "environment";
    if (stream) stream.getTracks().forEach((t) => t.stop());
    await start(next);
  }, [facing, stream, start]);

  return { type: "camera", stream, isStreaming, facing, start, stop, flip };
}
