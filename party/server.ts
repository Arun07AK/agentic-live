// PartyKit server — fan-out room for caster ↔ viewer messages.
// One room per match. Caster broadcasts commentary; viewers send reactions + language prefs.

import type * as Party from "partykit/server";

type Msg =
  | { type: "commentary"; text: string; lang: string; ts: number; tag?: string }
  | { type: "reaction"; emoji: string; ts: number }
  | { type: "lang"; lang: string }
  | { type: "scoreboard"; data: unknown; ts: number };

export default class IPLRoom implements Party.Server {
  constructor(readonly room: Party.Room) {}

  async onMessage(message: string, sender: Party.Connection) {
    let msg: Msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    // Tag with sender id for reactions/lang preferences
    const enriched =
      msg.type === "reaction" || msg.type === "lang"
        ? { ...msg, sender: sender.id }
        : msg;
    this.room.broadcast(JSON.stringify(enriched));
  }

  async onConnect(conn: Party.Connection) {
    // Notify caster that a new viewer joined
    this.room.broadcast(
      JSON.stringify({ type: "join", sender: conn.id, ts: Date.now() })
    );
  }
}

IPLRoom satisfies Party.Worker;
