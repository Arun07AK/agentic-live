import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BROADCAST_LANGUAGES,
  LANGUAGES,
  PRIMARY_BROADCAST_LANG,
  captionAction,
  type Language,
} from "../src/lib/agents/prompts";

const everyLine = [PRIMARY_BROADCAST_LANG, ...BROADCAST_LANGUAGES];
const viewerLanguages = (Object.keys(LANGUAGES) as Language[]).filter((l) => l !== "ISL");

test("each viewer gets every line exactly once", () => {
  for (const viewer of viewerLanguages) {
    const used = everyLine.filter((line) => captionAction(line, viewer) !== "ignore");
    assert.equal(used.length, 1, `${viewer} uses ${used.join(", ")}`);
  }
});

test("a viewer only pays for a translation the caster did not send", () => {
  for (const viewer of viewerLanguages) {
    const translated = everyLine.filter((line) => captionAction(line, viewer) === "translate");
    assert.deepEqual(translated, everyLine.includes(viewer) ? [] : [PRIMARY_BROADCAST_LANG], viewer);
  }
});
