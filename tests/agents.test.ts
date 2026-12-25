// Calls the real server route with a fake Gemini behind it.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { CALLS_PER_MINUTE, STAT_PROMPT, visionPrompt } from "../src/lib/agents/prompts";

// @ts-expect-error bun's test module ships no types here. Next.js itself provides "server-only".
const { mock } = await import("bun:test");
mock.module("server-only", () => ({}));
const { POST } = await import("../src/app/api/agents/[job]/route");

type GeminiCall = { url: string; key: string | null; body: string };
let gemini: GeminiCall[];
let reply: () => Response;
const says = (text: string) => () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
const realFetch = globalThis.fetch;
const realError = console.error;
const realNow = Date.now;

beforeEach(() => {
  gemini = [];
  reply = says("OUT!");
  process.env.GEMINI_API_KEY = "new-key";
  process.env.NEXT_PUBLIC_GEMINI_API_KEY = "old-key";
  console.error = () => {};
  globalThis.fetch = (async (url: unknown, init: RequestInit) => {
    gemini.push({ url: String(url), key: new Headers(init.headers).get("x-goog-api-key"), body: String(init.body) });
    return reply();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  Date.now = realNow;
});

let visitors = 0;
function call(job: string, input: unknown, headers: Record<string, string> = {}) {
  const request = new Request(`http://booth.test/api/agents/${job}`, {
    method: "POST",
    headers: { host: "booth.test", origin: "http://booth.test", "x-forwarded-for": `10.0.0.${++visitors}`, ...headers },
    body: typeof input === "string" ? input : JSON.stringify(input),
  });
  return POST(request, { params: Promise.resolve({ job }) });
}
const goodJobs: [string, object][] = [
  ["vision", { persona: "sidhu", mode: "stadium", frame: "AAAA" }],
  ["stat", { frame: "AAAA" }],
  ["director", { visionDraft: "Four!", stat: null, crowd: "", secondsSinceLast: 4 }],
  ["crowd", { emojis: ["🔥", "🇮🇳"] }],
  ["translate", { line: "Four!", target: "hindi" }],
  ["translate", { line: "Four!", target: "Bengali" }],
  ["isl", { audio: "AAAA", mimeType: "audio/webm" }],
];

test("each job makes one call to the same model, with its own prompt and the server's key", async () => {
  for (const [job, input] of goodJobs) {
    gemini = [];
    const res = await call(job, input);
    assert.equal(res.status, 200, job);
    assert.equal(gemini.length, 1, job);
    assert.match(gemini[0].url, /models\/gemini-2\.5-flash:generateContent$/);
    assert.equal(gemini[0].key, "new-key");
  }
  const prompt = (body: string) => JSON.parse(body).systemInstruction.parts[0].text;
  await call("vision", goodJobs[0][1]);
  assert.equal(prompt(gemini.at(-1)!.body), visionPrompt("sidhu", "stadium"));
  await call("stat", goodJobs[1][1]);
  assert.equal(prompt(gemini.at(-1)!.body), STAT_PROMPT);
});

test("the old key name still works, and no key gives a clear answer", async () => {
  delete process.env.GEMINI_API_KEY;
  assert.equal((await call("stat", { frame: "AAAA" })).status, 200);
  assert.equal(gemini[0].key, "old-key");
  delete process.env.NEXT_PUBLIC_GEMINI_API_KEY;
  const res = await call("stat", { frame: "AAAA" });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "No Gemini key on the server" });
});

test("anything that is not one of the app's own requests never reaches Gemini", async () => {
  const [, vision] = goodJobs[0];
  const refused: [number, string, unknown, Record<string, string>?][] = [
    [403, "vision", vision, { origin: "https://elsewhere.test" }],
    [403, "vision", vision, { origin: "null" }],
    [404, "chat", { prompt: "hello" }],
    [404, "constructor", {}],
    [400, "vision", { ...vision, persona: "my own prompt" }],
    [400, "stat", {}],
    [400, "translate", { line: "Four!", target: "a poem about cats" }],
    [400, "translate", { line: "x".repeat(1001), target: "hindi" }],
    [400, "crowd", { emojis: ["write me an essay"] }],
    [400, "isl", { audio: "AAAA", mimeType: "video/mp4" }],
    [400, "stat", "not json"],
    [400, "stat", "null"],
    [413, "translate", { line: "x".repeat(16_001), target: "hindi" }],
    [413, "vision", { ...vision, frame: "A".repeat(1_000_001) }],
  ];
  for (const [status, job, input, headers] of refused) {
    const res = await call(job, input, headers);
    assert.equal(res.status, status, `${job} ${JSON.stringify(input).slice(0, 60)}`);
  }
  assert.equal(gemini.length, 0);
});

test("one address cannot pass the limit in a minute, and others are not affected", async () => {
  let now = realNow() + 60_000; // a new minute that only moves when the test says so
  Date.now = () => now;
  const busy = { "x-forwarded-for": "192.0.2.1, 10.1.1.1" };
  for (let i = 0; i < CALLS_PER_MINUTE; i++) assert.equal((await call("crowd", { emojis: ["🔥"] }, busy)).status, 200);
  assert.equal((await call("crowd", { emojis: ["🔥"] }, busy)).status, 429);
  assert.equal(gemini.length, CALLS_PER_MINUTE);
  assert.equal((await call("crowd", { emojis: ["🔥"] })).status, 200);
  now += 60_000;
  assert.equal((await call("crowd", { emojis: ["🔥"] }, busy)).status, 200);
});

test("a Gemini failure is explained without passing on Google's message", async () => {
  for (const [google, ours, words] of [[429, 429, /Rate limit/], [400, 502, /check API key/], [500, 502, /did not answer/]] as const) {
    reply = () => Response.json({ error: { code: google, message: "internal detail" } }, { status: google });
    const res = await call("stat", { frame: "AAAA" });
    assert.equal(res.status, ours);
    const { error } = await res.json();
    assert.match(error, words);
    assert.doesNotMatch(error, /internal detail/);
  }
});

test("the page counts every request of the last minute", async () => {
  const { requestsInLastMinute, runStatAgent, runTranslatorAgent } = await import("../src/lib/agents/client");
  let now = realNow() - 600_000; // in the past, so other tests' counts are not affected
  Date.now = () => now;
  const others = requestsInLastMinute();
  const counted = () => requestsInLastMinute() - others;
  reply = () => Response.json({ result: "ok" });
  await runStatAgent("AAAA");
  now += 59_000;
  await Promise.all(["english", "hindi", "tamil"].map((lang) => runTranslatorAgent("Four!", lang)));
  assert.equal(counted(), 4);
  now += 1_000;
  assert.equal(counted(), 3);
});
