import assert from "node:assert/strict";
import test from "node:test";
import { historyGuidance, projectConversation } from "../app/lib/conversation-context.ts";

test("selection precedes blank removal and preserves provenance", () => {
  const assistant = { role: "assistant", mode: "internal_evidence", text: "  visible\nentry " };
  const blank = { content: "" };
  const items = [{ content: "outside" }, assistant, ...Array(5).fill(blank)];
  assert.deepEqual(projectConversation(items).history, [
    { role: "assistant", mode: "internal_evidence", content: "visible entry" },
  ]);
});

test("omit incomplete sentences instead of clipping a quantity, unit, identifier or emoji", () => {
  const project = content => projectConversation([{ content }]).history[0].content;
  assert.equal(project("x".repeat(500)), "x".repeat(500));
  assert.equal(project("x".repeat(501)), "[…]");
  for (const tail of ["123.45 mm", "12. mm", "AB-7/32", "😀"]) {
    assert.equal(project("Visible. ".padEnd(499, "x") + tail), "Visible. […]");
  }
  assert.equal(project("x".repeat(495) + ". " + "y".repeat(50)).length, 500);
  assert.equal(project("x".repeat(485) + " 12. " + "y".repeat(50)), "[…]");
});

test("only actual omissions trigger guidance, even for identical rendered text", () => {
  const literal = projectConversation([{ content: "[…]" }]);
  const clipped = projectConversation([{ content: "x".repeat(501) }]);
  assert.deepEqual(literal.history, clipped.history);
  assert.equal(historyGuidance(literal.historyOmitted), "");
  assert.ok(historyGuidance(clipped.historyOmitted));
  const item = { content: "x".repeat(500) };
  assert.equal(projectConversation(Array(6).fill(item)).historyOmitted, false);
  assert.equal(projectConversation(Array(7).fill(item)).historyOmitted, true);
});
