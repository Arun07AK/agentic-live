// PartyKit server — fan-out room for caster ↔ viewer messages.
// One room per match. The booth broadcasts commentary; viewers send reactions + language prefs.
//
// Who is the booth? There are no accounts. Every booth page makes up a secret and sends it when it
// connects; viewer pages have none. The first booth to send a line owns the room and nobody else can
// send lines there until it has been gone for two minutes. What this does not cover: anyone can open
// a booth, so a stranger can take a room name first; and the room forgets its owner when PartyKit
// restarts it. The limits below are per connection, so many connections get many times as much.

import type * as Party from "partykit/server";
import { LANGUAGES, REACTIONS } from "../src/lib/agents/prompts";

const MAX_CHARACTERS = 4000; // a line with its tag is about 200
const MAX_MESSAGES = 50; // per connection in WINDOW_MS; a busy booth sends about 15
const WINDOW_MS = 10_000;
const HOLD_ROOM_MS = 2 * 60_000;

type Guest = { secret: string | null; windowStart: number; count: number; live: boolean };

export default class IPLRoom implements Party.Server {
  private guests = new Map<Party.Connection, Guest>();
  private owner: string | null = null;
  private ownerLeft = 0;

  constructor(readonly room: Party.Room) {}

  onConnect(conn: Party.Connection, ctx: Party.ConnectionContext) {
    const secret = new URL(ctx.request.url).searchParams.get("caster");
    this.guests.set(conn, {
      secret: secret && secret.length >= 32 ? secret : null,
      windowStart: Date.now(),
      count: 0,
      live: true,
    });
    // Notify caster that a new viewer joined
    this.sendToAll(JSON.stringify({ type: "join", sender: conn.id, ts: Date.now() }));
  }

  onClose(conn: Party.Connection) {
    if (this.owner && this.guests.get(conn)?.secret === this.owner) this.ownerLeft = Date.now();
    this.guests.delete(conn);
  }

  onError(conn: Party.Connection) {
    this.onClose(conn);
  }

  onMessage(message: string | ArrayBuffer | ArrayBufferView, sender: Party.Connection) {
    const guest = this.guests.get(sender);
    if (!guest || typeof message !== "string" || message.length > MAX_CHARACTERS || tooFast(guest)) return;
    let msg: Record<string, unknown> | null;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }

    switch (msg?.type) {
      case "reaction":
        if (!REACTIONS.includes(msg.emoji as string)) return;
        return this.sendToAll(JSON.stringify({ type: "reaction", emoji: msg.emoji, ts: Number(msg.ts), sender: sender.id }));
      case "lang":
        if (!Object.keys(LANGUAGES).includes(msg.lang as string)) return;
        return this.sendToAll(JSON.stringify({ type: "lang", lang: msg.lang, sender: sender.id }));
      case "commentary":
        if (typeof msg.text !== "string" || typeof msg.lang !== "string") return;
      // falls through
      case "scoreboard":
        if (this.isLiveBooth(guest, sender)) this.sendToAll(message);
    }
  }

  /** To every open connection in turn, rather than by id as room.broadcast does. */
  private sendToAll(message: string) {
    for (const conn of this.guests.keys()) conn.send(message);
  }

  /** True if this guest owns the room, or can take it now. Tells a booth when its answer changes. */
  private isLiveBooth(guest: Guest, conn: Party.Connection): boolean {
    if (!guest.secret) return false;
    const ownerIsHere = [...this.guests.values()].some((g) => g.secret === this.owner);
    if (!this.owner || (!ownerIsHere && Date.now() - this.ownerLeft >= HOLD_ROOM_MS)) this.owner = guest.secret;
    const live = guest.secret === this.owner;
    if (live !== guest.live) {
      guest.live = live;
      conn.send(JSON.stringify({ type: "booth", live }));
    }
    return live;
  }
}

function tooFast(guest: Guest): boolean {
  const now = Date.now();
  if (now - guest.windowStart >= WINDOW_MS) {
    guest.windowStart = now;
    guest.count = 0;
  }
  return ++guest.count > MAX_MESSAGES;
}

IPLRoom satisfies Party.Worker;
