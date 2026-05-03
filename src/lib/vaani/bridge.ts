// Bridge to Vaani's /embed iframe via postMessage.
// Vaani repo: ~/AEKAY/HACKATHONS/vaani — proprietary prior IP, kept unmodified.
// Protocol confirmed by reading vaani/app/embed/page.tsx + vaani/vaani-ext/pip.js.

export const VAANI_EMBED_URL =
  "https://vaani-gold.vercel.app/embed?mode=cricket";

type VaaniMessage =
  | { type: "vaani.transcript"; text: string }
  | { type: "vaani.reset" };

/** Send a commentary line to the Vaani avatar for ISL signing. */
export function signWithVaani(iframe: HTMLIFrameElement | null, text: string) {
  if (!iframe?.contentWindow) return;
  if (!text || text.trim().length === 0) return;
  const msg: VaaniMessage = { type: "vaani.transcript", text };
  iframe.contentWindow.postMessage(msg, "*");
}

/** Reset the Vaani avatar's queue (between innings / scene change). */
export function resetVaani(iframe: HTMLIFrameElement | null) {
  if (!iframe?.contentWindow) return;
  const msg: VaaniMessage = { type: "vaani.reset" };
  iframe.contentWindow.postMessage(msg, "*");
}

/** Subscribe to Vaani's embed-ready ack so we know when to start sending. */
export function onVaaniReady(callback: () => void): () => void {
  const handler = (e: MessageEvent) => {
    if (e?.data?.type === "vaani.embed-ready") callback();
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}

/**
 * Throttle: Vaani avatar takes ~1.4s/sign × 2-3 signs.
 * Don't send more than 1 line per 3 seconds or queue overflows.
 */
export function createVaaniThrottle(iframe: () => HTMLIFrameElement | null) {
  let lastSent = 0;
  return (text: string) => {
    const now = Date.now();
    if (now - lastSent < 3000) return;
    lastSent = now;
    signWithVaani(iframe(), text);
  };
}
