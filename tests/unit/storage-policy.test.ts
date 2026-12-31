import assert from "node:assert/strict";
import { test } from "node:test";
import { selectDriveScope, type PolicyContext } from "../../src/lib/storage-policy";
import { pdfRange } from "../../src/lib/pdf-range";

const ctx = { tenantId: "lab", groupId: "group", userId: "researcher" };
const inherited: PolicyContext = {
  workspace: { mode: "workspace", allowGroupOverride: false, allowIndividualOverride: false },
  groupMode: "group",
  individualOverride: true,
};

test("workspace settings may independently enable group and personal overrides", () => {
  assert.deepEqual(selectDriveScope(ctx, inherited), { scope: "workspace", id: "lab" });
  for (const allowGroupOverride of [true, false]) {
    for (const allowIndividualOverride of [true, false]) {
      const selection = selectDriveScope(ctx, {
        ...inherited,
        workspace: { mode: "workspace", allowGroupOverride, allowIndividualOverride },
      });
      assert.deepEqual(selection, allowIndividualOverride ? { scope: "individual", id: "researcher" }
        : allowGroupOverride ? { scope: "group", id: "group" }
        : { scope: "workspace", id: "lab" });
    }
  }
});

test("workspaces without policies remain on legacy storage and ungrouped files use the workspace Drive in group mode", () => {
  assert.equal(selectDriveScope(ctx, { ...inherited, workspace: null }), null);
  assert.deepEqual(selectDriveScope({ ...ctx, groupId: null }, {
    ...inherited,
    workspace: { mode: "group", allowGroupOverride: false, allowIndividualOverride: false },
  }), { scope: "workspace", id: "lab" });
});

test("PDF byte ranges support suffixes, explicit positions, limits and invalid requests", () => {
  assert.deepEqual(pdfRange(null, 100), { start: 0, end: 99, partial: false });
  assert.deepEqual(pdfRange("bytes=40-1000", 100), { start: 40, end: 99, partial: true });
  assert.deepEqual(pdfRange("bytes=-10", 100), { start: 90, end: 99, partial: true });
  assert.deepEqual(pdfRange("bytes=3-", 100), { start: 3, end: 99, partial: true });
  for (const invalid of ["bytes=0-1,5-6", "bytes=100-", "bytes=50-49", "bytes=-0", "bytes=-"]) {
    assert.equal(pdfRange(invalid, 100), null);
  }
});
