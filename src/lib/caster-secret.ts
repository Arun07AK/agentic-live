// Tells the room server that this browser runs the booth (see party/server.ts).
// It goes only into the booth's own connection. Never put it in a link or on the screen.

const STORAGE_KEY = "agentic-live-caster-secret";
let secret: string | null = null;

/** The same secret every time in this browser, so a reload does not lose the room. */
export function casterSecret(): string {
  if (secret) return secret;
  try {
    secret = localStorage.getItem(STORAGE_KEY);
  } catch {} // storage blocked: the secret then lasts until the page closes
  if (!secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    secret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    try {
      localStorage.setItem(STORAGE_KEY, secret);
    } catch {}
  }
  return secret;
}
