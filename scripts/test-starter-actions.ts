import assert from "node:assert/strict";
import { starterActions, textStarters, textOnlyNotice } from "../app/lib/starter-actions.ts";

assert.equal(starterActions.length, 4, "the landing page must stay focused");
assert.deepEqual(
  starterActions.map((action) => action.label),
  [
    "Troubleshoot a fault",
    "Search technical documentation",
    "What do the standards say about…?",
    "Plan or calculate an elevator",
  ],
);

const serialized = JSON.stringify(starterActions);
assert.doesNotMatch(serialized, /[\p{Extended_Pictographic}]/u);
assert.doesNotMatch(serialized, /EN\s*81|Jobb(?:o|\u00f6)rse/i);

for (const action of starterActions) {
  assert.ok(action.id.trim());
  assert.ok(action.label.trim());
  assert.ok(action.initialQuestion.trim());
}

assert.deepEqual(textStarters.map(item => item.label), ["Describe a photo", "Ask about a document"]);
assert.match(textOnlyNotice, /No file is attached or analyzed/);
assert.match(textOnlyNotice, /sensitive/);
assert.match(textStarters[1].hint, /public reference/);
assert.equal(new Set([...starterActions, ...textStarters].map(item => item.id)).size, 6);
for (const item of textStarters) {
  assert.deepEqual(Object.keys(item).sort(), ["hint", "id", "initialQuestion", "label"]);
  assert.ok(item.initialQuestion.trim() && item.hint.trim());
}
console.log("starter actions: PASS");
