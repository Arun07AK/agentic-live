// The only way the pages reach Gemini. A caller picks one of the jobs below and gives its inputs;
// the prompt and the model of each job are fixed in sidecar.ts.

import {
  MissingKeyError,
  runAudioToISL,
  runCrowdAgent,
  runDirectorAgent,
  runStatAgent,
  runTranslatorAgent,
  runVisionAgent,
  type StatJSON,
} from "@/lib/agents/sidecar";
import {
  CALLS_PER_MINUTE,
  LANGUAGES,
  MODE_LABELS,
  PERSONA_LABELS,
  type Mode,
  type Persona,
} from "@/lib/agents/prompts";

const TEXT_BODY = 16_000; // bytes
const MEDIA_BODY = 1_000_000; // a frame is about 100 kB, a 6 second clip about 130 kB
const LINE = 1000; // characters; lines are about 12 words

class BadInput extends Error {}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) throw new BadInput();
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: T[]): T {
  if (!allowed.includes(value as T)) throw new BadInput();
  return value as T;
}
const keys = <T extends string>(labels: Record<T, string>) => Object.keys(labels) as T[];

type Input = Record<string, unknown>;
type Job = { maxBody: number; run: (input: Input) => Promise<unknown> };

const JOBS = new Map<string, Job>([
  ["vision", {
    maxBody: MEDIA_BODY,
    run: (i) =>
      runVisionAgent(
        oneOf<Persona>(i.persona, keys(PERSONA_LABELS)),
        oneOf<Mode>(i.mode, keys(MODE_LABELS)),
        text(i.frame, MEDIA_BODY)
      ),
  }],
  ["stat", { maxBody: MEDIA_BODY, run: (i) => runStatAgent(text(i.frame, MEDIA_BODY)) }],
  ["director", {
    maxBody: TEXT_BODY,
    run: (i) => {
      if (typeof i.stat !== "object" || typeof i.secondsSinceLast !== "number") throw new BadInput();
      return runDirectorAgent({
        visionDraft: text(i.visionDraft, LINE),
        stat: i.stat as StatJSON | null,
        crowd: text(i.crowd, LINE),
        secondsSinceLast: i.secondsSinceLast,
      });
    },
  }],
  ["crowd", {
    maxBody: TEXT_BODY,
    run: (i) => {
      if (!Array.isArray(i.emojis) || i.emojis.length > 60) throw new BadInput();
      return runCrowdAgent(i.emojis.map((emoji) => text(emoji, 16)));
    },
  }],
  ["translate", {
    maxBody: TEXT_BODY,
    // The booth names the language by its key, the viewer page by its label.
    run: (i) => runTranslatorAgent(text(i.line, LINE), oneOf(i.target, [...keys(LANGUAGES), ...Object.values(LANGUAGES)])),
  }],
  ["isl", {
    maxBody: MEDIA_BODY,
    run: (i) => runAudioToISL(text(i.audio, MEDIA_BODY), oneOf(i.mimeType, ["audio/webm", "audio/mp4", "audio/ogg"])),
  }],
]);

// Browsers always say which site a POST comes from, so other sites cannot use a visitor to spend
// our quota. A program can claim any origin; only the limit below slows that down.
function sameOrigin(req: Request): boolean {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(req.headers.get("origin") ?? "").host === host;
  } catch {
    return false;
  }
}

// A plain counter per address. What it does not cover: on a serverless host every running copy of
// this function counts for itself, and counts start again when a copy restarts, so the true limit
// is higher. Someone with many addresses gets the limit once per address, and people behind one
// network share it. On a host that does not set x-forwarded-for itself (Vercel does), a caller can
// invent an address. The only firm limit on cost is a spending cap on the Google project.
const calls = new Map<string, number>();
let minuteStart = 0;

function overLimit(req: Request): boolean {
  const now = Date.now();
  if (now - minuteStart >= 60_000) {
    calls.clear();
    minuteStart = now;
  }
  const address = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "";
  const count = (calls.get(address) ?? 0) + 1;
  calls.set(address, count);
  return count > CALLS_PER_MINUTE;
}

/** The body as text, or null as soon as it is longer than allowed. */
async function readBody(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > max || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > max) return null;
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(req: Request, { params }: { params: Promise<{ job: string }> }) {
  if (!sameOrigin(req)) return fail(403, "Only this site's own pages can call this");
  const job = JOBS.get((await params).job);
  if (!job) return fail(404, "No such agent");
  if (overLimit(req)) return fail(429, "Too many AI calls from this network — wait a minute");
  const body = await readBody(req, job.maxBody);
  if (body === null) return fail(413, "Request too large");

  try {
    return Response.json({ result: await job.run(JSON.parse(body) ?? {}) });
  } catch (e) {
    if (e instanceof BadInput || e instanceof SyntaxError) return fail(400, "Bad request");
    // Google's own message goes to the server log only.
    console.error("agent call failed:", e);
    if (e instanceof MissingKeyError) return fail(503, "No Gemini key on the server");
    const status = (e as { status?: number }).status;
    if (status === 429) return fail(429, "Rate limit — slowing down (free tier ~10 req/min)");
    if (status === 400 || status === 401 || status === 403) return fail(502, "Bad request to Gemini — check API key");
    return fail(502, "Gemini did not answer");
  }
}
