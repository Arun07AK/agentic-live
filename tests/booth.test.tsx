// Drives the real caster page (and the home page clock) in a simulated browser, with fake camera, microphone and server.
import { Window } from "happy-dom";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

const SPEED = 100; // run the app's timers and clock 100x faster
const win = new Window({
  url: "http://localhost/caster",
  settings: { disableIframePageLoading: true }, // never load the real avatar page
});
const realSetTimeout = globalThis.setTimeout;
const realSetInterval = globalThis.setInterval;
const sleep = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));
const realNow = Date.now;
const began = realNow();
Date.now = () => began + (realNow() - began) * SPEED;

/** Waits as long as a slow machine needs, up to 4 seconds. */
async function until(done: () => boolean, message: string) {
  for (let i = 0; i < 400 && !done(); i++) await sleep(10);
  assert.ok(done(), message);
}

class FakeTrack extends EventTarget {
  live = true;
  stop() { this.live = false; }
}
class FakeStream {
  tracks = [new FakeTrack()];
  getTracks() { return this.tracks; }
}
class FakeRecorder {
  static isTypeSupported() { return true; }
  state = "inactive";
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  start() { this.state = "recording"; }
  stop() {
    if (this.state !== "recording") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new win.Blob(["x".repeat(4096)]) as unknown as Blob });
    this.onstop?.();
  }
}
let sockets: FakeSocket[] = []; // the open page's connections to its room
class FakeSocket extends EventTarget {
  readyState = 1;
  constructor(readonly url: string) {
    super();
    realSetTimeout(() => {
      this.dispatchEvent(new Event("open"));
      sockets.push(this);
    }, 0);
  }
  send(message: string) { output.push(`sent ${message}`); }
  close() {}
}

let camera: FakeStream;
let microphone: FakeStream;
let cameraError: Error | null = null; // set to make the browser refuse the camera
let microphoneError: Error | null = null;
let microphoneAsked = false;
let microphonePrompt: Promise<void> | null = null; // set to leave the permission question open
let audioCalls = 0;
let output: string[] = []; // everything the booth spoke, sent to the room or signed
let held: { job: string; asked: boolean; answer: Promise<void> } | null = null; // set to delay one agent's answer
let shared: { url: string }[] = [];

Object.defineProperty(win.HTMLMediaElement.prototype, "srcObject", { set() {}, configurable: true });
Object.defineProperty(win.HTMLVideoElement.prototype, "videoWidth", { value: 640 });
Object.defineProperty(win.HTMLIFrameElement.prototype, "contentWindow", {
  value: { postMessage: (m: { type: string }) => { if (m.type === "vaani.transcript") output.push("signed"); } },
});
Object.assign(win.HTMLCanvasElement.prototype, {
  getContext: () => ({ drawImage() {} }),
  toDataURL: () => "data:image/jpeg;base64,AAAA",
});
Object.assign(win.navigator, {
  share: async (invite: { url: string }) => { shared.push(invite); },
  mediaDevices: {
    getUserMedia: async (c: { audio: unknown }) => {
      if (c.audio) {
        microphoneAsked = true;
        await microphonePrompt;
        if (microphoneError) throw microphoneError;
        return (microphone = new FakeStream());
      }
      if (cameraError) throw cameraError;
      return (camera = new FakeStream());
    },
  },
});
Object.assign(win, {
  speechSynthesis: { getVoices: () => [{ name: "Daniel", lang: "en" }], speak: (u: { text: string }) => { output.push(`spoke ${u.text}`); }, cancel() {}, resume() {} },
});
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement, FileReader: win.FileReader, Blob: win.Blob,
  HTMLIFrameElement: win.HTMLIFrameElement,
  SpeechSynthesisUtterance: class { constructor(readonly text: string) {} },
  MediaRecorder: FakeRecorder,
  WebSocket: FakeSocket,
  setTimeout: (f: () => void, ms = 0) => realSetTimeout(f, ms / SPEED),
  setInterval: (f: () => void, ms = 0) => realSetInterval(f, ms / SPEED),
  fetch: async (url: string) => {
    if (url === "/api/agents/isl") audioCalls++;
    if (held && url === `/api/agents/${held.job}`) {
      held.asked = true;
      await held.answer;
    }
    return Response.json({ result: "FOUR" });
  },
});
Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: CasterPage } = await import("../src/app/caster/page");
const { default: HomePage } = await import("../src/app/page");

let unmount = () => {};
afterEach(() => unmount());

async function open(page: React.ReactElement) {
  const host = win.document.createElement("div");
  win.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  unmount = () => { root.unmount(); host.remove(); };
  // act() waits until the page is listening for the avatar's ready message.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await act(async () => root.render(page));
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  return host;
}
async function openBooth() {
  audioCalls = 0;
  sockets = [];
  const host = await open(<CasterPage />);
  const press = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent.includes(label))!.click();
  return { host, press, start: () => press("START THE BOOTH") };
}
const avatarReady = () =>
  win.dispatchEvent(new win.MessageEvent("message", { data: { type: "vaani.embed-ready" } }));

test("signing works when the avatar finishes loading after the booth starts", async () => {
  const booth = await openBooth();
  booth.start();
  await sleep(100);
  assert.equal(audioCalls, 0);
  avatarReady();
  await until(() => audioCalls > 0, "no audio was sent for signing");
});

test("the microphone and AI calls stop when the picture ends outside the app", async () => {
  const booth = await openBooth();
  avatarReady();
  booth.start();
  await until(() => audioCalls > 1, "the booth never kept listening");
  camera.tracks[0].dispatchEvent(new Event("ended"));
  await sleep(100);
  const callsWhenEnded = audioCalls;
  await sleep(400);
  assert.equal(audioCalls, callsWhenEnded);
  assert.equal(microphone.tracks[0].live, false);
});

test("the booth proves itself to the room, and the invite never carries that proof", async () => {
  const booth = await openBooth();
  await until(() => sockets.length > 0, "the booth never connected to its room");
  const secret = new URL(sockets[0].url).searchParams.get("caster")!;
  assert.match(secret, /^[0-9a-f]{32}$/);
  shared = [];
  booth.press("SHARE INVITE");
  await until(() => shared.length > 0, "nothing was shared");
  assert.equal(shared[0].url, "http://localhost/viewer/ipl-room");
  assert.ok(!booth.host.innerHTML.includes(secret), "the secret is on the page");
});

test("a booth is told when another booth has the room", async () => {
  const booth = await openBooth();
  await until(() => sockets.length > 0, "the booth never connected to its room");
  const roomSays = (live: boolean) =>
    sockets[0].dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "booth", live }) }));
  const warning = () => booth.host.querySelector("[role=alert]")?.textContent ?? "";
  roomSays(false);
  await until(() => warning().includes("Another booth is live"), "no warning was shown");
  roomSays(true);
  await until(() => warning() === "", "the warning stayed");
});

test("the counter shows requests, not agent cards, and returns to zero after Stop", async () => {
  const booth = await openBooth();
  const shown = () => Number(/(\d+)\/MIN/.exec(booth.host.textContent)![1]);
  booth.start();
  await until(() => shown() > 6, "the counter never passed the number of agent cards");
  booth.press("STOP");
  await until(() => shown() === 0, "the counter never came back down");
});

test("a refused camera is explained, and Start works once it is allowed", async () => {
  const booth = await openBooth();
  const warning = () => booth.host.querySelector("[role=alert]")?.textContent ?? "";
  cameraError = new DOMException("Permission denied", "NotAllowedError");
  microphoneAsked = false;
  booth.start();
  await until(() => warning().includes("camera is blocked"), "nothing was shown").finally(() => { cameraError = null; });
  assert.equal(microphoneAsked, false);
  booth.start();
  await until(() => booth.host.textContent.includes("STOP") && warning() === "", "the booth did not start");
});

test("a microphone allowed only after Stop is switched off again, also when the booth was restarted", async () => {
  for (const restart of [false, true]) {
    const booth = await openBooth();
    const answer = Promise.withResolvers<void>();
    microphonePrompt = answer.promise;
    microphoneAsked = false;
    booth.start();
    await until(() => microphoneAsked && booth.host.textContent.includes("STOP"), "the booth did not start");
    booth.press("STOP");
    await until(() => booth.host.textContent.includes("START THE BOOTH"), "the booth did not stop");
    microphonePrompt = null;
    const before = microphone;
    if (restart) {
      booth.start();
      await until(() => microphone !== before, "the restarted booth has no microphone");
    }
    const current = microphone;
    answer.resolve();
    await until(() => microphone !== current, "the first question was never answered");
    await until(() => !microphone.tracks[0].live, "the late microphone stayed on");
    if (restart) assert.equal(current.tracks[0].live, true);
    unmount();
  }
});

test("nothing is spoken, sent or signed after Stop, whichever agent was still working", async () => {
  for (const job of ["vision", "director", "translate", "isl"]) {
    const booth = await openBooth();
    avatarReady();
    output = [];
    booth.start();
    await until(() => ["spoke FOUR", "sent", "signed"].every((o) => output.some((line) => line.startsWith(o))), "the booth never got going");
    const answer = Promise.withResolvers<void>();
    held = { job, asked: false, answer: answer.promise };
    await until(() => held!.asked, `${job} was never asked`);
    booth.press("STOP");
    output = [];
    held = null;
    answer.resolve();
    await sleep(100);
    assert.deepEqual(output, [], `after Stop, while ${job} was working`);
    unmount();
  }
});

test("the home page clock shows Indian time to a visitor anywhere", async () => {
  const before = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const host = await open(<HomePage />);
    const clock = () => /(\d\d):(\d\d):\d\d IST/.exec(host.textContent);
    await until(() => !!clock(), "no clock on the page");
    const shown = Number(clock()![1]) * 60 + Number(clock()![2]);
    const utc = new Date();
    const india = utc.getUTCHours() * 60 + utc.getUTCMinutes() + 330;
    assert.ok((india - shown + 1440) % 1440 <= 1, `${clock()![0]} is ${(india - shown + 1440) % 1440} minutes behind India`);
  } finally {
    if (before) process.env.TZ = before;
    else delete process.env.TZ;
  }
});

test("a refused microphone is explained while the commentary goes on, until Stop", async () => {
  const booth = await openBooth();
  const warning = () => booth.host.querySelector("[role=alert]")?.textContent ?? "";
  microphoneError = new DOMException("Permission denied", "NotAllowedError");
  output = [];
  booth.start();
  await until(() => warning().includes("microphone is blocked"), "nothing was shown").finally(() => { microphoneError = null; });
  await until(() => output.some((line) => line.startsWith("sent")), "the commentary stopped too");
  booth.press("STOP");
  await until(() => warning() === "", "the message stayed after Stop");
  booth.start();
  await until(() => booth.host.textContent.includes("STOP"), "the booth did not start again");
  await sleep(100);
  assert.equal(warning(), "");
});
