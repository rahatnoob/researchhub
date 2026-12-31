import assert from "node:assert/strict";
import { test } from "node:test";
import { nextSequenceCode } from "../../src/lib/review-templates";

test("nextSequenceCode auto-increments RO, RQ, IC, EC, and QA codes without collisions", () => {
  assert.equal(nextSequenceCode("RO", []), "RO1");
  assert.equal(nextSequenceCode("RO", [{ code: "RO1", position: 0 }]), "RO2");
  assert.equal(nextSequenceCode("RQ", []), "RQ1");
  assert.equal(nextSequenceCode("RQ", [{ code: "RQ1", position: 0 }]), "RQ2");
  // Deleting RQ1 preserves position monotonicity and avoids colliding with RQ2.
  assert.equal(nextSequenceCode("RQ", [{ code: "RQ2", position: 1 }]), "RQ3");
  // Skips manually chosen codes case-insensitively.
  assert.equal(
    nextSequenceCode("RQ", [
      { code: "RQ1", position: 0 },
      { code: "rq3", position: 1 },
    ]),
    "RQ4",
  );
  assert.equal(nextSequenceCode("IC", []), "IC1");
  assert.equal(nextSequenceCode("EC", [{ code: "EC1", position: 0 }]), "EC2");
  assert.equal(
    nextSequenceCode(
      "QA",
      Array.from({ length: 8 }, (_, i) => ({ code: `QA${i + 1}`, position: i })),
    ),
    "QA9",
  );
});
