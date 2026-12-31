// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Release 7) — E2E tests
// Verifies:
//   1. PRISMA reconciliation table + external manuscript version
//      tracking (v1 -> v2) with version-scoped PRISMA 2020 checklist
//      confirmations ("Prev v1" hint without overwriting v1).
//   2. Comprehensive final-export blockers on both /reporting UI and
//      direct GET /export?purpose=final (HTTP 409), plus mandatory draft
//      labeling (X-Export-Purpose: draft, -draft filenames, SVG badge)
//      on requests without purpose=final.
//   3. Immutable append-only evidence packages (SHA-256 manifest JSON)
//      and non-destructive handoff to Submissions (updates in Submissions
//      sync live to SLR dashboard without duplicating submissions or
//      altering earlier evidence packages).
// =============================================================

import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Release 7)", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("tracks external manuscript versions with version-scoped PRISMA checklist confirmations and Prev v1 hints", async ({
    page,
  }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });

    // PRISMA reconciliation table renders
    await expect(page.getByRole("heading", { name: "PRISMA 2020 flow reconciliation" })).toBeVisible();
    await expect(page.getByText("Database identification vs. screened", { exact: true })).toBeVisible();
    await expect(page.getByText("Formal screening completion", { exact: true })).toBeVisible();

    // Register external manuscript v1
    await page.locator("#ext-ms-label").fill("Initial submission draft");
    await page.locator("#ext-ms-file").fill("uav-vio-slr-v1.docx");
    await page.getByRole("button", { name: "Register v1" }).click();
    await expect(page.getByText("Registered manuscript v1 — Initial submission draft")).toBeVisible();

    // Confirm prisma_6 on v1 at "Methods, p. 4"
    await page.getByLabel("Location for prisma_6").fill("Methods, p. 4");
    await page.getByLabel("Confirm prisma_6").check();
    const prisma6RowV1 = page.locator("li").filter({ has: page.getByLabel("Location for prisma_6") }).first();
    await prisma6RowV1.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Confirmed prisma_6 on v1")).toBeVisible();

    // Register external manuscript v2 (automatically selected as latest)
    await page.locator("#ext-ms-label").fill("Revised post-feedback draft");
    await page.locator("#ext-ms-file").fill("uav-vio-slr-v2.docx");
    await page.getByRole("button", { name: "Register v2" }).click();
    await expect(page.getByText("Registered manuscript v2 — Revised post-feedback draft")).toBeVisible();

    // v2 displays Prev v1 hint without marking v2 confirmed
    const prisma6RowV2 = page.locator("li").filter({ has: page.getByLabel("Location for prisma_6") }).first();
    await expect(prisma6RowV2.getByText("Prev v1: Methods, p. 4")).toBeVisible();
    await expect(page.getByLabel("Confirm prisma_6")).not.toBeChecked();

    // Copy previous location via "Use prev", adjust to page 6, and confirm on v2
    await prisma6RowV2.getByRole("button", { name: "Use prev" }).click();
    await expect(page.getByLabel("Location for prisma_6")).toHaveValue("Methods, p. 4");
    await page.getByLabel("Location for prisma_6").fill("Methods, p. 6");
    await page.getByLabel("Confirm prisma_6").check();
    await prisma6RowV2.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Confirmed prisma_6 on v2")).toBeVisible();

    // Switch back to v1 and verify "Methods, p. 4" is preserved untouched
    await page.getByRole("link", { name: /v1: Initial submission draft/ }).click();
    await expect(page.getByText("Viewing v1 — Initial submission draft")).toBeVisible();
    await expect(page.getByLabel("Location for prisma_6")).toHaveValue("Methods, p. 4");
    await expect(page.getByLabel("Confirm prisma_6")).toBeChecked();
  });

  test("blocks final exports across UI and direct routes until all blockers clear and labels non-final exports as drafts", async ({
    page,
  }) => {
    // Simulate a legacy locked review with incomplete protocol core + pending P002 + flagged finding
    await dbQuery("UPDATE literature_reviews SET search_strategy_notes=NULL WHERE id='review-uav-vio'");
    const rqRows = await dbQuery("SELECT id FROM review_questions WHERE review_id='review-uav-vio' ORDER BY position LIMIT 1");
    const rqId = String(rqRows[0].id);
    await dbQuery(
      `INSERT INTO review_findings (id, tenant_id, review_id, question_id, title, statement, impact_status, revision, confidence_level, created_at, updated_at)
       VALUES ('rf-block-test', 'tenant-default', 'review-uav-vio', ?, 'Blocked finding', 'Needs re-check.', 'needs_review', 1, 'low', unixepoch(), unixepoch())`,
      [rqId],
    );

    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });

    // /reporting UI displays all 7 blockers (Release 7 + stabilization) and locks final downloads
    await expect(page.getByText("Final export blocked (7)")).toBeVisible();
    await expect(page.getByText(/Complete 1 upgraded protocol core check.*Search strategy/)).toBeVisible();
    await expect(page.getByText(/1 formal record still pending screening decision/)).toBeVisible();
    await expect(page.getByText(/1 structured finding requires impact review/)).toBeVisible();
    await expect(page.getByText(/1 pilot extraction value on included studies/)).toBeVisible();
    await expect(page.getByText(/require verification or reconciliation before final export/)).toBeVisible();
    await expect(page.getByText(/1 structured finding has zero linked evidence sources/)).toBeVisible();
    await expect(page.getByText(/PRISMA 2020 counts have 2 discrepancies/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Final submission bundle \(\.zip\) \(locked\)/ })).toBeDisabled();

    // Direct purpose=final returns HTTP 409 with named blockers
    const blockedRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=bundle&purpose=final"));
    expect(blockedRes.status()).toBe(409);
    const blockedJson = await blockedRes.json();
    const codes = blockedJson.blockers.map((b: { code: string }) => b.code);
    expect(codes).toContain("protocol_core_incomplete");
    expect(codes).toContain("screening_pending");
    expect(codes).toContain("impact_findings");

    // Direct exports without purpose=final NEVER emit final artifacts: draft header, -draft filename, SVG badge
    const draftSvgRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=prisma-svg"));
    expect(draftSvgRes.status()).toBe(200);
    expect(draftSvgRes.headers()["x-export-purpose"]).toBe("draft");
    expect(draftSvgRes.headers()["content-disposition"]).toContain("-draft.svg");
    expect(await draftSvgRes.text()).toContain("Draft · Incomplete review");

    const draftMdRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown"));
    expect(draftMdRes.status()).toBe(200);
    expect(draftMdRes.headers()["x-export-purpose"]).toBe("draft");
    expect(draftMdRes.headers()["content-disposition"]).toContain("-draft");
    expect(draftMdRes.headers()["content-disposition"]).toContain(".md");

    // Resolve all 3 blockers + satisfy stabilization prerequisites (verified extractions, PRISMA exception via UI, sourced finding)
    await dbQuery("UPDATE literature_reviews SET search_strategy_notes='Concept blocks piloted in IEEE Xplore and Scopus.' WHERE id='review-uav-vio'");
    await dbQuery(
      "UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch() WHERE review_id='review-uav-vio' AND status!='empty'",
    );
    await dbQuery("DELETE FROM review_findings WHERE id='rf-block-test'");

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Seeded aggregate search totals documented for E2E verification.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();
    await expect(page.getByText("Ready for final export")).toBeVisible();

    const finalMdRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(finalMdRes.status()).toBe(200);
    expect(finalMdRes.headers()["x-export-purpose"]).toBe("final");
    expect(finalMdRes.headers()["content-disposition"]).not.toContain("-draft");

    // Archive Final Evidence Package #1
    await page.locator("#pkg-label").fill("Final submission v1");
    await page.locator("#pkg-kind").selectOption("final");
    await page.getByRole("button", { name: "Create final evidence package" }).click();
    await expect(page.getByText(/Archived final evidence package #1/)).toBeVisible();
  });

  test("preserves immutable evidence package snapshots when Submissions updates and manuscript handoff advances v1 -> v2", async ({
    page,
  }) => {
    // Prepare review so final package #1 can be created (screening complete, extractions verified, PRISMA exception via UI)
    await dbQuery(
      "UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch() WHERE review_id='review-uav-vio' AND status!='empty'",
    );

    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Seeded aggregate search totals documented for E2E verification.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();

    // Register external manuscript v1
    await page.locator("#ext-ms-label").fill("Initial journal draft");
    await page.getByRole("button", { name: "Register v1" }).click();
    await expect(page.getByText("Registered manuscript v1 — Initial journal draft")).toBeVisible();

    // Create Final Evidence Package #1 linked to v1
    await page.locator("#pkg-label").fill("Submission package v1");
    await page.locator("#pkg-kind").selectOption("final");
    await page.getByRole("button", { name: "Create final evidence package" }).click();
    await expect(page.getByText(/Archived final evidence package #1/)).toBeVisible();

    // Fetch Package #1 JSON and record digest/manifest
    const pkgRows = await dbQuery(
      "SELECT id, digest FROM review_evidence_packages WHERE review_id='review-uav-vio' ORDER BY package_number LIMIT 1",
    );
    const pkgId = String(pkgRows[0].id);
    const originalDigest = String(pkgRows[0].digest);

    const pkgResBefore = await page.request.get(
      tApi(`/reviews/review-uav-vio/export?format=package-json&packageId=${pkgId}`),
    );
    expect(pkgResBefore.status()).toBe(200);
    expect(pkgResBefore.headers()["x-export-purpose"]).toBe("historical-package");
    const pkgBefore = await pkgResBefore.json();
    expect(pkgBefore.digest).toBe(originalDigest);
    expect(pkgBefore.manifest.externalManuscript.versionNumber).toBe(1);

    // Hand off v1 to Submissions (creates exactly 1 linked submission)
    await page.getByRole("button", { name: "Hand off to Submissions" }).click();
    await expect(page.getByText(/Created linked paper submission/)).toBeVisible();

    const subRows = await dbQuery("SELECT submission_id FROM literature_reviews WHERE id='review-uav-vio'");
    const submissionId = String(subRows[0].submission_id);
    expect(submissionId).toBeTruthy();

    // Dashboard shows linked submission status Drafting
    await page.goto(tPath("/reviews/review-uav-vio"), { waitUntil: "networkidle" });
    await expect(page.getByText("Drafting", { exact: true }).first()).toBeVisible();

    // Simulate peer-review revision decision inside Submissions
    await dbQuery("UPDATE submissions SET status='revision' WHERE id=?", [submissionId]);
    await dbQuery(
      `INSERT INTO review_decisions (id, submission_id, round, decision, reviewer_comments, received_at)
       VALUES ('dec-r1-major', ?, 1, 'major_revision', 'Clarify PRISMA exclusion counts.', unixepoch())`,
      [submissionId],
    );

    // Register external manuscript v2 and update handoff pointer WITHOUT creating a duplicate submission
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("#ext-ms-label").fill("R1 revised manuscript");
    await page.getByRole("button", { name: "Register v2" }).click();
    await expect(page.getByText("Registered manuscript v2 — R1 revised manuscript")).toBeVisible();

    await page.getByLabel("Selected manuscript version").selectOption({ label: "v2 — R1 revised manuscript" });
    await page.getByRole("button", { name: "Update handoff to v2" }).click();
    await expect(page.getByText(/Recorded handoff to existing submission for v2/)).toBeVisible();

    // Still only 1 submission linked to this review
    const reviewSubCount = await dbQuery(
      "SELECT COUNT(*) AS cnt FROM submissions WHERE title LIKE 'Visual-Inertial Odometry for Resource-Constrained UAV Navigation%'",
    );
    expect(Number(reviewSubCount[0].cnt)).toBe(1);

    // Dashboard reflects live Revision + Round 1: Major revision from Submissions
    await page.goto(tPath("/reviews/review-uav-vio"), { waitUntil: "networkidle" });
    await expect(page.getByText("Revision", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Round 1.*Major revision/i)).toBeVisible();

    // Earlier Evidence Package #1 digest & manifest remain completely unchanged
    const pkgResAfter = await page.request.get(
      tApi(`/reviews/review-uav-vio/export?format=package-json&packageId=${pkgId}`),
    );
    expect(pkgResAfter.status()).toBe(200);
    const pkgAfter = await pkgResAfter.json();
    expect(pkgAfter.digest).toBe(originalDigest);
    expect(pkgAfter.manifest.externalManuscript.versionNumber).toBe(1);
    expect(pkgAfter.manifest).toEqual(pkgBefore.manifest);
  });
});
