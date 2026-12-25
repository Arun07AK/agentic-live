// Who may send what in a watch-party room.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type * as Party from "partykit/server";
import IPLRoom from "../party/server";

const realNow = Date.now;
let now: number;
let server: IPLRoom;
let everyoneGot: Record<string, unknown>[];
const BOOTH_A = "a".repeat(32);
const BOOTH_B = "b".repeat(32);

beforeEach(() => {
  now = 1_000_000;
  Date.now = () => now;
  everyoneGot = [];
  server = new IPLRoom({ broadcast: (m: string) => everyoneGot.push(JSON.parse(m)) } as unknown as Party.Room);
});
afterEach(() => {
  Date.now = realNow;
});

let ids = 0;
function join(secret?: string) {
  const told: Record<string, unknown>[] = [];
  const conn = { id: `c${++ids}`, send: (m: string) => told.push(JSON.parse(m)) } as unknown as Party.Connection;
  const url = `http://party.test/parties/main/ipl-room?_pk=${conn.id}${secret ? `&caster=${secret}` : ""}`;
  server.onConnect(conn, { request: new Request(url) } as unknown as Party.ConnectionContext);
  everyoneGot = [];
  return {
    id: conn.id,
    told,
    leave: () => server.onClose?.(conn),
    /** Sends one message and returns what the whole room received because of it. */
    say(msg: unknown) {
      everyoneGot = [];
      server.onMessage(typeof msg === "string" ? msg : JSON.stringify(msg), conn);
      return everyoneGot;
    },
  };
}
const line = { type: "commentary", text: "FOUR!", lang: "hinglish", tag: "EXCITED", ts: 5 };
const score = { type: "scoreboard", data: { score: "10/1" }, ts: 5 };

test("the booth's lines reach the room; a viewer's lines and scores do not", () => {
  const booth = join(BOOTH_A);
  const viewer = join();
  assert.deepEqual(booth.say(line), [line]);
  assert.deepEqual(booth.say(score), [score]);
  assert.deepEqual(viewer.say(line), []);
  assert.deepEqual(viewer.say(score), []);
  assert.deepEqual(join("short").say(line), []);
});

test("a viewer cannot send lines even before a booth has started", () => {
  assert.deepEqual(join().say(line), []);
});

test("viewers can still react and choose a language", () => {
  const viewer = join();
  assert.deepEqual(viewer.say({ type: "reaction", emoji: "🔥", ts: 7 }), [{ type: "reaction", emoji: "🔥", ts: 7, sender: viewer.id }]);
  assert.deepEqual(viewer.say({ type: "lang", lang: "tamil" }), [{ type: "lang", lang: "tamil", sender: viewer.id }]);
});

test("the first booth to send a line keeps the room, and the other booth is told once", () => {
  const first = join(BOOTH_A);
  const second = join(BOOTH_B);
  first.say(line);
  assert.deepEqual(second.say(line), []);
  assert.deepEqual(second.say(line), []);
  assert.deepEqual(second.told, [{ type: "booth", live: false }]);
  assert.deepEqual(first.say(line), [line]);
  assert.deepEqual(first.told, []);
});

test("a booth keeps its room across a reload and gives it up two minutes after it leaves", () => {
  const first = join(BOOTH_A);
  const second = join(BOOTH_B);
  first.say(line);
  first.leave();
  now += 119_000;
  assert.deepEqual(second.say(line), []);
  const reloaded = join(BOOTH_A);
  assert.deepEqual(reloaded.say(line), [line]);
  now += 3_600_000; // quiet for an hour, but still there
  assert.deepEqual(second.say(line), []);
  reloaded.leave();
  now += 120_000;
  assert.deepEqual(second.say(line), [line]);
  assert.deepEqual(second.told.at(-1), { type: "booth", live: true });
});

test("messages that are broken, unknown or too long are dropped", () => {
  const booth = join(BOOTH_A);
  const viewer = join();
  for (const msg of ["not json", "null", "5", { type: "join" }, { type: "booth", live: false }, { type: "reaction", emoji: "buy now" },
    { type: "reaction" }, { type: "lang", lang: "constructor" }]) assert.deepEqual(viewer.say(msg), [], JSON.stringify(msg));
  assert.deepEqual(booth.say({ ...line, text: { not: "text" } }), []);
  assert.deepEqual(booth.say({ ...line, text: "x".repeat(4000) }), []);
});

test("one connection cannot flood the room, and may go on after a pause", () => {
  const viewer = join();
  const other = join();
  const react = { type: "reaction", emoji: "🔥", ts: 7 };
  for (let i = 0; i < 50; i++) assert.equal(viewer.say(react).length, 1);
  assert.equal(viewer.say(react).length, 0);
  assert.equal(other.say(react).length, 1);
  now += 10_000;
  assert.equal(viewer.say(react).length, 1);
});
