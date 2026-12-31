// =============================================================
// SYSTEMATIC LITERATURE REVIEWS — Stabilization E2E tests
// Covers all 11 findings from the independent review:
//   1. Blinded dual extraction (SSR HTML redaction), stale-revision
//      verification conflict, pilot/unverified synthesis & export
//      protection, and pre-deletion impact flagging (study & field).
//   2. Keep-separate DOI guard + draft reclassification, PRISMA
//      discrepancy blocking & exception note, -draft filename suffix
//      on all direct formats, design-specific quality CSV rows, and
//      manuscript document-identity lock after PRISMA confirmation.
//   3. Screening round isolation (reopened round rejects prior-round
//      consensus proposal) & explicit manager override requirement.
// =============================================================

import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("SLR Stabilization Release", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("enforces server-side dual extraction blinding, stale-revision verification guard, pilot/unverified protection, and deletion impact flagging", async ({
    page,
  }) => {
    test.setTimeout(60_000);

    // --- High #3: Server-side blinding in dual_independent mode ---
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='dual_independent' WHERE id='review-uav-vio'");
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await expect(page).toHaveURL(/study=/);
    const readerUrl = page.url();

    const arifDual = page.getByRole("heading", { name: /Dual independent extraction & reconciliation · P001/ }).locator("..").locator("..");
    await arifDual.getByLabel("Extraction field").selectOption({ label: "Localization Accuracy" });
    await arifDual.getByLabel("Independent value").fill("SECRET_999_RMSE");
    await arifDual.getByLabel("Unit (optional)").fill("m RMSE");
    await arifDual.getByLabel("Experimental condition").fill("BLIND_COND_42");
    await arifDual.getByLabel("Source location").fill("BLIND_TABLE_7");
    await arifDual.getByRole("button", { name: "Submit independent extraction" }).click();
    await expect(page.getByText("Independent extraction recorded for Localization Accuracy")).toBeVisible();

    // Kamal fetches raw HTML before submitting — peer's value, condition, and source MUST NOT appear anywhere in SSR HTML!
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    const rawRes = await page.request.get(readerUrl);
    expect(rawRes.status()).toBe(200);
    const rawHtml = await rawRes.text();
    expect(rawHtml).not.toContain("SECRET_999_RMSE");
    expect(rawHtml).not.toContain("BLIND_COND_42");
    expect(rawHtml).not.toContain("BLIND_TABLE_7");

    // --- High #5: Stale-revision check on second-reviewer verification ---
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='second_reviewer' WHERE id='review-uav-vio'");
    await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'");
    await page.goto(readerUrl, { waitUntil: "networkidle" });

    // Capture Kamal's stale rev 1 VerificationRow, then amend Localization Accuracy directly in DB to rev + 1
    await dbQuery(
      "UPDATE review_extraction_values SET value='0.44', revision=revision+1, verification_status='unverified' WHERE review_id='review-uav-vio' AND status='extracted'",
    );
    const kamalPanel = page.getByRole("heading", { name: /Second-reviewer verification · P001/ }).locator("..").locator("..").locator("..");
    await kamalPanel.getByRole("button", { name: "Verify", exact: true }).first().click();
    await expect(page.getByText(/changed from rev \d+ to rev \d+/i).first()).toBeVisible();

    // --- High #2: Pilot / unverified values block final export & stay excluded from synthesis options ---
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=1, verification_status='needs_revision' WHERE review_id='review-uav-vio' AND status='extracted'",
    );
    const blockedPilot = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(blockedPilot.status()).toBe(409);
    const blockedPilotJson = await blockedPilot.json();
    const pilotCodes = blockedPilotJson.blockers.map((b: { code: string }) => b.code);
    expect(pilotCodes).toContain("extraction_pilot_pending");

    // Graduate pilot & verify all P001 values + document PRISMA exception via UI (binds signature)
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch() WHERE review_id='review-uav-vio' AND status!='empty'",
    );
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Aggregate seeded IEEE count used in stabilization test.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();

    // Create a finding citing P001's first extracted value
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=answers"), { waitUntil: "networkidle" });
    await page.getByText("Add structured finding for RQ1").click();
    const findingForm = page.locator("details").filter({ hasText: "Add structured finding for RQ1" }).first();
    await findingForm.getByLabel("Finding title").fill("Verified baseline finding");
    await findingForm.getByLabel("Finding statement").fill("Tightly coupled VIO runs accurately on embedded MAVs.");
    await findingForm.locator("input[name='extractionValueIds']").first().check();
    await findingForm.getByRole("button", { name: "Add finding to RQ1" }).click();
    await expect(page.getByText('Added finding "Verified baseline finding"')).toBeVisible();

    // --- Recheck #1: Pilot/needs_revision value on excluded study P003 MUST NOT leak into final JSON or CSV ---
    const p3Rows = await dbQuery("SELECT id FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P003' LIMIT 1");
    const fieldRows = await dbQuery("SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' ORDER BY position LIMIT 1");
    const p3Id = String(p3Rows[0].id);
    const fieldId = String(fieldRows[0].id);
    await dbQuery(
      `INSERT INTO review_extraction_values (id, tenant_id, review_id, study_id, field_id, status, value, is_pilot, verification_status, revision, created_at, updated_at)
       VALUES ('ev-p3-leak', 'tenant-default', 'review-uav-vio', ?, ?, 'extracted', 'EXCLUDED_LEAK_TOKEN_777', 1, 'needs_revision', 1, unixepoch(), unixepoch())`,
      [p3Id, fieldId],
    );

    const okFinal = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(okFinal.status()).toBe(200);
    expect(await okFinal.text()).not.toContain("EXCLUDED_LEAK_TOKEN_777");

    const okCsv = await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-extraction&purpose=final"));
    expect(okCsv.status()).toBe(200);
    expect(await okCsv.text()).not.toContain("EXCLUDED_LEAK_TOKEN_777");

    // Conflicting preview/pool options with purpose=final are rejected with HTTP 400
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=quality-svg&scope=all&purpose=final"))).status()).toBe(400);
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-extraction&pool=all&purpose=final"))).status()).toBe(400);
    await dbQuery("DELETE FROM review_extraction_values WHERE id='ev-p3-leak'");

    // --- Recheck #2: Switching to dual_independent with 0 observations blocks final export even if previously verified ---
    await dbQuery("DELETE FROM review_observations WHERE review_id='review-uav-vio'");
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='dual_independent' WHERE id='review-uav-vio'");
    const blockedDual = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(blockedDual.status()).toBe(409);
    expect((await blockedDual.json()).blockers.map((b: { code: string }) => b.code)).toContain("extraction_verification_pending");
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='second_reviewer' WHERE id='review-uav-vio'");

    // --- High #1: Deleting P001 flags the finding needs_review AND blocks final export (409)! ---
    page.once("dialog", (d) => d.accept());
    await page.goto(readerUrl, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Remove study from review" }).click();
    await expect(page.getByText(/Removed P001/)).toBeVisible();

    const blockedAfterDelete = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(blockedAfterDelete.status()).toBe(409);
    const afterDeleteJson = await blockedAfterDelete.json();
    expect(afterDeleteJson.blockers.map((b: { code: string }) => b.code)).toContain("findings_without_sources");
  });

  test("blocks Keep-separate with duplicate DOI, gates PRISMA discrepancies, appends -draft to all direct exports, aligns quality CSV applicability, and pins manuscript document identity", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await login(page, "kamal@lab.test");

    // --- Medium #8: Every direct download without purpose=final carries X-Export-Purpose: draft AND -draft filename ---
    for (const fmt of [
      "csv-inventory",
      "csv-extraction",
      "csv-gaps",
      "csv-existing-reviews",
      "bib",
      "ris",
      "prisma-svg",
      "markdown",
      "bundle",
    ]) {
      const res = await page.request.get(tApi(`/reviews/review-uav-vio/export?format=${fmt}`));
      expect(res.status(), `format=${fmt}`).toBe(200);
      expect(res.headers()["x-export-purpose"], `header purpose for ${fmt}`).toBe("draft");
      expect(res.headers()["content-disposition"], `filename for ${fmt}`).toContain("-draft");
    }

    // --- Medium #10: Exported quality CSV marks inapplicable design criteria as "N/A (by design)" ---
    await dbQuery(
      "UPDATE review_studies SET study_design='experimental_flight' WHERE review_id='review-uav-vio' AND paper_code='P001'",
    );
    await dbQuery(
      `INSERT INTO review_quality_criteria (id, tenant_id, review_id, code, question, applicable_designs, position, created_at)
       VALUES ('qc-sim-only', 'tenant-default', 'review-uav-vio', 'QA9', 'Simulation realism validated?', '["simulation"]', 9, unixepoch())`,
    );
    const qaCsvRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-quality"));
    expect(qaCsvRes.status()).toBe(200);
    const qaCsv = await qaCsvRes.text();
    expect(qaCsv).toContain('"P001","QA9","N/A (by design)"');

    // --- Medium #7: PRISMA discrepancy blocks purpose=final until reconciled or exception documented ---
    await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'");
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch() WHERE review_id='review-uav-vio' AND status!='empty'",
    );
    const blockedPrisma = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(blockedPrisma.status()).toBe(409);
    expect((await blockedPrisma.json()).blockers.map((b: { code: string }) => b.code)).toContain("prisma_unreconciled");

    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    // Recheck #6: Only ONE PRISMA exception form renders on /reporting
    await expect(page.getByLabel("PRISMA reconciliation exception note")).toHaveCount(1);
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Seeded aggregate IEEE totals predate per-record import.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();
    await expect(page.getByText("Ready for final export")).toBeVisible();

    // Recheck #3: Changed search count invalidates old exception signature; empty review also invalidates it
    const origSearchRows = await dbQuery("SELECT id, records_retrieved FROM review_searches WHERE review_id='review-uav-vio' AND phase='formal' LIMIT 1");
    const origSearchId = String(origSearchRows[0].id);
    const origRetrieved = Number(origSearchRows[0].records_retrieved);
    await dbQuery("UPDATE review_searches SET records_retrieved=? WHERE id=?", [origRetrieved + 5, origSearchId]);
    const blockedChangedCount = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(blockedChangedCount.status()).toBe(409);
    expect((await blockedChangedCount.json()).blockers.map((b: { code: string }) => b.code)).toContain("prisma_unreconciled");
    await dbQuery("UPDATE review_searches SET records_retrieved=? WHERE id=?", [origRetrieved, origSearchId]);

    await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P001'");
    const blockedEmpty = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(blockedEmpty.status()).toBe(409);
    expect((await blockedEmpty.json()).blockers.map((b: { code: string }) => b.code)).toContain("prisma_unreconciled");
    await dbQuery("UPDATE review_studies SET final_decision='included' WHERE review_id='review-uav-vio' AND paper_code='P001'");
    await page.reload({ waitUntil: "networkidle" });

    // --- Medium #11: Replacing manuscript file/URL after confirming PRISMA item is refused ---
    await page.locator("#ext-ms-label").fill("Submitted v1");
    await page.locator("#ext-ms-file").fill("slr-v1.docx");
    await page.getByRole("button", { name: "Register v1" }).click();
    await expect(page.getByText("Registered manuscript v1 — Submitted v1")).toBeVisible();

    await page.getByLabel("Location for prisma_6").fill("Methods, p. 4");
    await page.getByLabel("Confirm prisma_6").check();
    await page.locator("li").filter({ has: page.getByLabel("Location for prisma_6") }).first().getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Confirmed prisma_6 on v1")).toBeVisible();

    await page.locator("summary", { hasText: "Edit manuscript v1 details" }).click();
    await expect(page.getByLabel("Edit file name for v1")).toHaveAttribute("readonly", "");
    await expect(page.getByText(/URL and file name are locked to preserve PRISMA checklist provenance/)).toBeVisible();

    // --- High #4: Keep separate with existing DOI is blocked; fixing DOI reclassifies and creates distinct study ---
    const p1DoiRows = await dbQuery(
      "SELECT r.doi FROM review_studies s JOIN library_references r ON s.reference_id = r.id WHERE s.review_id='review-uav-vio' AND s.paper_code='P001'",
    );
    const p1Doi = String(p1DoiRows[0].doi);
    const searchRows = await dbQuery("SELECT id FROM review_searches WHERE review_id='review-uav-vio' AND phase='formal' LIMIT 1");
    const searchId = String(searchRows[0].id);

    await page.goto(tPath("/reviews/review-uav-vio/searches?tab=import"), { waitUntil: "networkidle" });
    await page.locator("#import-search").selectOption(searchId);
    await page.locator("#import-text").fill(
      ["TY  - JOUR", "TI  - Completely Different Follow-Up Title", "AU  - Gomez, L.", "PY  - 2025", `DO  - ${p1Doi}`, "ER  - "].join("\n"),
    );
    await page.getByRole("button", { name: "Preview & check duplicates" }).click();
    await expect(page.getByRole("button", { name: "Save to draft queue" })).toBeVisible();
    await page.getByRole("button", { name: "Save to draft queue" }).click();
    await expect(page.getByText(/Saved \d+ record.*to the draft import queue/i).first()).toBeVisible();

    // Select "Keep separate" WITHOUT clearing/changing the colliding DOI -> release MUST fail!
    await page.goto(tPath("/reviews/review-uav-vio/searches?section=imports"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Keep separate" }).click();
    await expect(page.getByText("Draft batch updated").first()).toBeVisible();
    await page.getByRole("button", { name: "Release to formal screening" }).click();
    await expect(page.getByText(/shares DOI/i).first()).toBeVisible();

    // Recheck #4: Correct the DOI in place on the duplicate card, reclassify, and release cleanly without discarding!
    await page.getByLabel("Edit DOI for record 1").fill("10.9999/stabilization.distinct.2025");
    await page.getByRole("button", { name: "Save & reclassify" }).click();
    await expect(page.getByText("Draft batch updated").first()).toBeVisible();
    await page.getByRole("button", { name: "Release to formal screening" }).click();
    await expect(page.getByText(/Released batch:/)).toBeVisible();
    await expect(page.getByLabel("Study pool").getByText("Completely Different Follow-Up Title")).toBeVisible();
  });

  test("isolates screening consensus proposals by round and requires explicit override for direct manager adjudication", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    // Create a Round 1 dual-blind T/A conflict on P002 (Arif already has a seeded include vote; Kamal excludes)
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/conflict/i).first()).toBeVisible();

    // Manager Kamal tries direct adjudication WITHOUT checking override -> rejected!
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"), { waitUntil: "networkidle" });
    await page.getByLabel("Resolution note").first().fill("Direct resolve without override");
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(page.getByText(/Override|Request adjudication/i).first()).toBeVisible();

    // Arif proposes consensus in Round 1
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"), { waitUntil: "networkidle" });
    await page.getByText("Step 1: Propose reviewer consensus").click();
    await page.getByLabel("Consensus rationale").fill("Round 1 consensus proposal");
    await page.getByRole("button", { name: "Propose consensus" }).click();
    await expect(page.getByText(/Consensus proposal recorded/)).toBeVisible();

    // Grab Round 1 proposal messageId, resolve Round 1 via override, then REOPEN P002 into Round 2
    const msgRows = await dbQuery(
      "SELECT id, screening_round FROM review_conflict_messages WHERE kind='consensus_proposal' ORDER BY created_at DESC LIMIT 1",
    );
    const round1MsgId = String(msgRows[0].id);
    expect(Number(msgRows[0].screening_round)).toBe(1);

    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Discard draft" }).click();
    await page.getByLabel("Final decision").selectOption("excluded_ta");
    const ecSelect = page.getByLabel("Exclusion criterion (if excluding)");
    const ec1Val = await ecSelect.locator("option").filter({ hasText: /^EC1:/ }).first().getAttribute("value");
    await ecSelect.selectOption(ec1Val!);
    await page.getByLabel(/Override consensus workflow/).check();
    await page.getByLabel("Resolution note").first().fill("Manager override to finalize round 1.");
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(page.getByText(/Conflict resolved for P002/)).toBeVisible();

    // Reopen P002 (increments screening_round -> 2)
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=decided"), { waitUntil: "networkidle" });
    page.once("dialog", (d) => d.accept());
    const p002Item = page.getByRole("listitem").filter({ hasText: "P002" }).first();
    await p002Item.getByRole("button", { name: "Undo / Re-open" }).click();
    await expect(page.getByText(/re-opened/i).first()).toBeVisible();

    const studyRows = await dbQuery("SELECT screening_round FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P002'");
    expect(Number(studyRows[0].screening_round)).toBe(2);

    // Confirm Round 1 proposal is NOT offered as active in Round 2 (even if conflicts recur)
    await dbQuery(
      "UPDATE review_studies SET screening_stage='title_abstract', final_decision='pending' WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Send to full text" }).first().click();
    await expect(page.getByText(/Vote saved/i).first()).toBeVisible();
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/conflict/i).first()).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"), { waitUntil: "networkidle" });
    await expect(page.getByText("Discussion & consensus — Round 2 (0)")).toBeVisible();
    await expect(page.getByText("Prior rounds history (1 archived)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm consensus" })).toHaveCount(0);
    // Double-check DB still has the archived Round 1 proposal untouched
    const archivedCheck = await dbQuery("SELECT id, screening_round FROM review_conflict_messages WHERE id=?", [round1MsgId]);
    expect(archivedCheck).toHaveLength(1);
    expect(Number(archivedCheck[0].screening_round)).toBe(1);

    // Recheck #5: Escalating and confirming consensus in Round 2 record screening_round=2,
    // and advancing to full_text clears adjudication_requested_at!
    await page.getByRole("button", { name: "Escalate to adjudicator" }).click();
    await expect(page.getByText("Escalated P002 to adjudicator.")).toBeVisible();
    const escMsgRows = await dbQuery(
      "SELECT screening_round FROM review_conflict_messages WHERE kind='adjudication_request' ORDER BY created_at DESC LIMIT 1",
    );
    expect(Number(escMsgRows[0].screening_round)).toBe(2);

    await page.getByText("Step 1: Propose reviewer consensus").click();
    await page.getByLabel("Consensus rationale").fill("Round 2 consensus to advance to full text");
    await page.getByRole("button", { name: "Propose consensus" }).click();
    await expect(page.getByText(/Consensus proposal recorded/)).toBeVisible();

    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm consensus" }).click();
    await expect(page.getByText(/Consensus recorded for P002/)).toBeVisible();

    const confirmMsgRows = await dbQuery(
      "SELECT screening_round FROM review_conflict_messages WHERE kind='consensus_confirm' ORDER BY created_at DESC LIMIT 1",
    );
    expect(Number(confirmMsgRows[0].screening_round)).toBe(2);
    const afterAdvance = await dbQuery(
      "SELECT screening_stage, adjudication_requested_at FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    expect(String(afterAdvance[0].screening_stage)).toBe("full_text");
    expect(afterAdvance[0].adjudication_requested_at).toBeNull();
  });

  test("prevents duplicate condition-specific outcomes on concurrent clicks, resolves superseded values after protocol amendment, and shows pilot graduation for pilot observations", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);

    // Prepare P001 with all values verified in second_reviewer mode, P002 excluded, and PRISMA exception bound via UI
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='second_reviewer' WHERE id='review-uav-vio'");
    await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'");
    await dbQuery(
      "UPDATE review_extraction_values SET is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch() WHERE review_id='review-uav-vio' AND status!='empty'",
    );
    const p1Rows = await dbQuery("SELECT id FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P001' LIMIT 1");
    const p1Id = String(p1Rows[0].id);
    const locFieldRows = await dbQuery(
      "SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND label='Localization Accuracy' LIMIT 1",
    );
    const locFieldId = String(locFieldRows[0].id);
    const powerFieldRows = await dbQuery(
      "SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND label='Power Consumption' LIMIT 1",
    );
    const powerFieldId = String(powerFieldRows[0].id);

    // Make sure Localization Accuracy has an extracted verified value on P001 so we can cite it
    await dbQuery(
      `INSERT INTO review_extraction_values (id, tenant_id, review_id, study_id, field_id, status, value, unit, is_pilot, verification_status, verified_by_id, verified_at, updated_by_id, revision, created_at, updated_at)
       VALUES ('ev-loc-p1', 'tenant-default', 'review-uav-vio', ?, ?, 'extracted', '0.12', 'm RMSE', 0, 'verified', 'user-kamal', unixepoch(), 'user-arif', 1, unixepoch(), unixepoch())
       ON CONFLICT(study_id, field_id) DO UPDATE SET status='extracted', value='0.12', unit='m RMSE', is_pilot=0, verification_status='verified', verified_by_id='user-kamal', verified_at=unixepoch(), updated_by_id='user-arif'`,
      [p1Id, locFieldId],
    );

    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Aggregate seeded IEEE count documented for verification test.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();

    // --- Verify #1: Create a finding citing P001 Localization Accuracy, then amend mode second_reviewer -> dual_independent ---
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=answers"), { waitUntil: "networkidle" });
    await page.getByText("Add structured finding for RQ1").click();
    const findingForm = page.locator("details").filter({ hasText: "Add structured finding for RQ1" }).first();
    await findingForm.getByLabel("Finding title").fill("Accuracy finding pre-amendment");
    await findingForm.getByLabel("Finding statement").fill("VIO achieves 0.12 m RMSE baseline.");
    await findingForm.getByLabel(/P001 · Localization Accuracy/).check();
    await findingForm.getByRole("button", { name: "Add finding to RQ1" }).click();
    await expect(page.getByText('Added finding "Accuracy finding pre-amendment"')).toBeVisible();

    // Satisfy all OTHER fields with reconciled dual observations so Localization Accuracy & Power Consumption are isolated
    const otherFields = await dbQuery(
      "SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND id NOT IN (?, ?)",
      [locFieldId, powerFieldId],
    );
    for (const f of otherFields) {
      const fid = String(f.id);
      await dbQuery(
        `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, note, is_pilot, reconciled_at, reconciled_by_id, reconciliation_disposition, created_at)
         VALUES (?, 'review-uav-vio', ?, 'user-arif', ?, 'ok', 'seed', 0, unixepoch(), 'user-kamal', 'agreed', unixepoch())`,
        [`obs-a-${fid}`, p1Id, fid],
      );
      await dbQuery(
        `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, note, is_pilot, reconciled_at, reconciled_by_id, reconciliation_disposition, created_at)
         VALUES (?, 'review-uav-vio', ?, 'user-kamal', ?, 'ok', 'seed', 0, unixepoch(), 'user-kamal', 'agreed', unixepoch())`,
        [`obs-k-${fid}`, p1Id, fid],
      );
    }
    // Mark Power Consumption verified pair too initially so only Localization Accuracy tests amendment superseding
    await dbQuery(
      `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, unit, condition_note, note, is_pilot, created_at)
       VALUES ('obs-pow-a', 'review-uav-vio', ?, 'user-arif', ?, '4.2', 'W', 'Hover', 'seed', 0, unixepoch())`,
      [p1Id, powerFieldId],
    );
    await dbQuery(
      `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, unit, condition_note, note, is_pilot, created_at)
       VALUES ('obs-pow-k', 'review-uav-vio', ?, 'user-kamal', ?, '7.8', 'W', 'Aggressive flight', 'seed', 0, unixepoch())`,
      [p1Id, powerFieldId],
    );

    // Amend protocol via UI: second_reviewer -> dual_independent
    await page.goto(tPath("/reviews/review-uav-vio/protocol"), { waitUntil: "networkidle" });
    const protoForm = page.locator("form").filter({ has: page.getByLabel("07 · Extraction verification mode") }).first();
    await protoForm.getByLabel("07 · Extraction verification mode").selectOption("dual_independent");
    await protoForm.locator("[name='changeRationale']").fill("Upgrading review to dual independent extraction.");
    await protoForm.getByRole("button", { name: "Save protocol details" }).click();
    await expect(page.getByText("Protocol amended and logged")).toBeVisible();

    const invalidatedLoc = await dbQuery(
      "SELECT verification_status FROM review_extraction_values WHERE study_id=? AND field_id=?",
      [p1Id, locFieldId],
    );
    expect(String(invalidatedLoc[0].verification_status)).toBe("unverified");

    // --- Concurrent double click on "Keep both as separate measurements" for Power Consumption ---
    const readerHref = tPath(`/reviews/review-uav-vio/studies?sheet=extraction&pool=included&study=${p1Id}`);
    const page2 = await context.newPage();
    await page.goto(readerHref, { waitUntil: "networkidle" });
    await page2.goto(readerHref, { waitUntil: "networkidle" });

    const btn1 = page.getByRole("button", { name: "Keep both as separate measurements" }).first();
    const btn2 = page2.getByRole("button", { name: "Keep both as separate measurements" }).first();
    await Promise.all([btn1.click(), btn2.click()]);
    await page.waitForTimeout(1500);
    await page2.waitForTimeout(1500);
    await page2.close();

    const powOutcomes = await dbQuery(
      "SELECT id FROM review_outcomes WHERE review_id='review-uav-vio' AND study_id=? AND metric='Power Consumption'",
      [p1Id],
    );
    expect(powOutcomes).toHaveLength(2);

    // --- Now submit differing conditions for Localization Accuracy & click Keep both ---
    await dbQuery(
      `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, unit, condition_note, note, is_pilot, created_at)
       VALUES ('obs-loc-a', 'review-uav-vio', ?, 'user-arif', ?, '0.11', 'm RMSE', 'EuRoC MH01', 'seed', 0, unixepoch())`,
      [p1Id, locFieldId],
    );
    await dbQuery(
      `INSERT INTO review_observations (id, review_id, study_id, reviewer_id, field_id, value, unit, condition_note, note, is_pilot, created_at)
       VALUES ('obs-loc-k', 'review-uav-vio', ?, 'user-kamal', ?, '0.19', 'm RMSE', 'TUM-VI room1', 'seed', 0, unixepoch())`,
      [p1Id, locFieldId],
    );
    await page.goto(readerHref, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Keep both as separate measurements" }).first().click();
    await expect(page.getByText(/Saved both condition-specific measurements for Localization Accuracy/)).toBeVisible();

    const locRowAfter = await dbQuery(
      "SELECT value, verification_note FROM review_extraction_values WHERE study_id=? AND field_id=?",
      [p1Id, locFieldId],
    );
    expect(String(locRowAfter[0].value)).toBe("0.12");
    expect(String(locRowAfter[0].verification_note)).toContain("Superseded by condition-specific dual measurements");

    // Readiness MUST now report ONLY impact_findings (NOT extraction_verification_pending)!
    const afterSupersede = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(afterSupersede.status()).toBe(409);
    const afterCodes = (await afterSupersede.json()).blockers.map((b: { code: string }) => b.code);
    expect(afterCodes).toContain("impact_findings");
    expect(afterCodes).not.toContain("extraction_verification_pending");

    // --- Follow-up #3: Retain finding — confirming while citing obsolete 0.12 MUST fail! ---
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=answers"), { waitUntil: "networkidle" });
    const findingCard = page.locator("div[id^='finding-']").filter({ hasText: "Accuracy finding pre-amendment" }).first();
    await expect(findingCard.getByText(/Superseded — unlink and cite replacement outcome/i)).toBeVisible();
    await findingCard.getByRole("button", { name: "Confirm finding still holds" }).click();
    await expect(page.getByText(/Cannot confirm finding while it still cites superseded value/i).first()).toBeVisible();
    await expect(findingCard.getByText("Needs impact review")).toBeVisible();

    // Unlink obsolete 0.12 citation, link BOTH replacement condition-specific outcomes, then confirm!
    await findingCard.getByRole("button", { name: "Unlink" }).first().click();
    await expect(page.getByText(/Removed source link|Unlinked/i).first()).toBeVisible();

    const linkDetails = findingCard.locator("details").filter({ hasText: "Link another evidence source" }).first();
    if (!(await linkDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await findingCard.locator("summary", { hasText: "Link another evidence source" }).click();
    }
    const outcomeSelect = findingCard.getByLabel("Condition-specific outcome to link");
    const eurocOpt = await outcomeSelect.locator("option").filter({ hasText: "EuRoC MH01" }).first().getAttribute("value");
    await outcomeSelect.selectOption(eurocOpt!);
    await findingCard.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByText(/Linked source to/i).first()).toBeVisible();

    if (!(await linkDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await findingCard.locator("summary", { hasText: "Link another evidence source" }).click();
    }
    const tumOpt = await outcomeSelect.locator("option").filter({ hasText: "TUM-VI room1" }).first().getAttribute("value");
    await outcomeSelect.selectOption(tumOpt!);
    await findingCard.getByRole("button", { name: "Link", exact: true }).click();
    await expect(findingCard.getByText("Localization Accuracy: 0.19 m RMSE [TUM-VI room1]", { exact: true })).toBeVisible();

    await findingCard.getByRole("button", { name: "Confirm finding still holds" }).click();
    await expect(page.getByText(/Confirmed "Accuracy finding pre-amendment"/i).first()).toBeVisible();

    // Clear RQ answer impact flag if set by pre-amendment change
    await dbQuery("UPDATE review_answers SET impact_status='current' WHERE review_id='review-uav-vio'");

    // Export final JSON while RETAINING the finding and verify measurement-level traceability!
    const finalJsonRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(finalJsonRes.status()).toBe(200);
    const finalJson = await finalJsonRes.json();
    const exportedPowOutcomes = finalJson.outcomes.filter((o: { metric: string }) => o.metric === "Power Consumption");
    const exportedLocOutcomes = finalJson.outcomes.filter((o: { metric: string }) => o.metric === "Localization Accuracy");
    expect(exportedPowOutcomes).toHaveLength(2);
    expect(exportedLocOutcomes).toHaveLength(2);
    expect(finalJson.extValues.some((v: { value: string | null }) => v.value === "0.12")).toBe(false);
    const accuracyFindingSources = finalJson.findingSources.filter(
      (s: { outcomeId: string | null }) => Boolean(s.outcomeId),
    );
    expect(accuracyFindingSources).toHaveLength(2);
    expect(
      finalJson.findingSources.some((s: { extractionValueId: string | null }) => s.extractionValueId === "ev-loc-p1"),
    ).toBe(false);

    // --- Follow-up #2: Switching dual_independent -> single MUST NOT resurrect superseded 0.12 ---
    await page.goto(tPath("/reviews/review-uav-vio/protocol"), { waitUntil: "networkidle" });
    const protoFormSingle = page.locator("form").filter({ has: page.getByLabel("07 · Extraction verification mode") }).first();
    await protoFormSingle.getByLabel("07 · Extraction verification mode").selectOption("single");
    await protoFormSingle.locator("[name='changeRationale']").fill("Switching to single mode to verify superseded value stays excluded.");
    await protoFormSingle.getByRole("button", { name: "Save protocol details" }).click();
    await expect(page.getByText("Protocol amended and logged")).toBeVisible();

    const singleJsonRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(singleJsonRes.status()).toBe(200);
    const singleJson = await singleJsonRes.json();
    expect(singleJson.extValues.some((v: { value: string | null }) => v.value === "0.12")).toBe(false);
    expect(singleJson.outcomes.filter((o: { metric: string }) => o.metric === "Localization Accuracy")).toHaveLength(2);

    // --- Follow-up #1: Pilot observations & derived outcomes block final export across single AND second_reviewer modes ---
    await dbQuery("UPDATE review_extraction_values SET is_pilot=0 WHERE review_id='review-uav-vio'");
    await dbQuery("UPDATE review_observations SET is_pilot=1 WHERE id IN ('obs-pow-a', 'obs-pow-k')");

    const blockedPilotSingle = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(blockedPilotSingle.status()).toBe(409);
    expect((await blockedPilotSingle.json()).blockers.map((b: { code: string }) => b.code)).toContain("extraction_pilot_pending");

    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='second_reviewer' WHERE id='review-uav-vio'");
    const blockedPilotSecond = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(blockedPilotSecond.status()).toBe(409);
    expect((await blockedPilotSecond.json()).blockers.map((b: { code: string }) => b.code)).toContain("extraction_pilot_pending");

    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), { waitUntil: "networkidle" });
    await expect(page.getByText(/2 pilot observations/)).toBeVisible();
    await page.getByRole("button", { name: "Graduate pilot to formal" }).click();
    await expect(page.getByText(/Graduated 2 pilot/)).toBeVisible();

    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='single' WHERE id='review-uav-vio'");
    const clearedPilotObs = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(clearedPilotObs.status()).toBe(200);
    const clearedJson = await clearedPilotObs.json();
    expect(clearedJson.outcomes.filter((o: { metric: string }) => o.metric === "Power Consumption")).toHaveLength(2);
  });
});
