import { dbQuery, expect, lockTestProtocol, login, resetDb, tPath, test } from "./helpers";

test.describe("SLR Release 5 — Formal Retrieval, Dedup, Screening & Adjudication", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("draft import queue, multi-run search provenance, exploratory match promotion & related version linking", async ({
    page,
  }) => {
    await login(page, "arif@lab.test");
    await dbQuery("UPDATE literature_reviews SET planned_databases=? WHERE id=?", [
      "IEEE Xplore, Scopus",
      "review-uav-vio",
    ]);

    await page.goto(tPath("/reviews/review-uav-vio/searches"));
    await expect(page.getByRole("heading", { name: "Search plan" })).toBeVisible();
    await expect(page.getByText("0 of 2 planned databases searched")).toBeVisible();

    // Save a draft import batch BEFORE linking a search run (contains 1 new + 1 exploratory match matching P004 + 1 uncertain metadata-only duplicate of P001 + 1 missing title error)
    const [p004] = await dbQuery(
      "SELECT r.title, r.doi FROM review_studies s JOIN library_references r ON s.reference_id = r.id WHERE s.review_id='review-uav-vio' AND s.paper_code='P004'",
    );
    const [p001] = await dbQuery(
      "SELECT r.title, r.year FROM review_studies s JOIN library_references r ON s.reference_id = r.id WHERE s.review_id='review-uav-vio' AND s.paper_code='P001'",
    );

    const draftRis = [
      "TY  - JOUR",
      "TI  - Brand New Release5 VIO Benchmark",
      "AU  - Patel, S.",
      "PY  - 2025",
      "DO  - 10.1109/r5.new.2025",
      "ER  - ",
      "TY  - JOUR",
      `TI  - ${p004.title}`,
      "PY  - 2018",
      `DO  - ${p004.doi}`,
      "ER  - ",
      "TY  - JOUR",
      `TI  - ${p001.title}`,
      `PY  - ${p001.year ?? 2018}`,
      "ER  - ",
      "TY  - JOUR",
      "AU  - Missing, Title",
      "PY  - 2025",
      "ER  - ",
    ].join("\n");

    await page.locator("#import-text").fill(draftRis);
    await page.getByRole("button", { name: "Save to draft queue" }).click();
    await expect(page.getByRole("main").getByText("Saved 4 records to the draft import queue.")).toBeVisible();

    // Draft records stay out of formal study pool until released
    await expect(page.getByLabel("Study pool").getByText("Brand New Release5 VIO Benchmark")).toHaveCount(0);

    // Log two formal search runs on IEEE Xplore -> Run #1 and Run #2
    for (let i = 1; i <= 2; i++) {
      await page.locator("#search-db").fill("IEEE Xplore");
      await page.locator("#search-query").fill(`("UAV" AND "VIO") /* run ${i} */`);
      await page.locator("#search-retrieved").fill("4");
      await page.getByRole("button", { name: "Log search" }).click();
      await expect(page.getByText("Logged IEEE Xplore search")).toBeVisible();
    }
    await expect(page.getByLabel("Search log").locator("li", { hasText: "IEEE Xplore" }).getByText("Run #1")).toBeVisible();
    await expect(page.getByLabel("Search log").locator("li", { hasText: "IEEE Xplore" }).getByText("Run #2")).toBeVisible();

    // In Draft import queue: link Run #1, fix missing title, resolve uncertain match as Related versions, then release!
    await page.goto(tPath("/reviews/review-uav-vio/searches?section=imports"));
    const draftRunSelect = page.getByLabel(/Linked search run for draft/).first();
    const run1Val = await draftRunSelect.locator("option").filter({ hasText: /IEEE Xplore · Run #1/ }).getAttribute("value");
    await draftRunSelect.selectOption(run1Val!);
    await expect(page.getByText("Draft batch updated")).toBeVisible();

    await page.getByLabel(/Fix title for record 4/).fill("Recovered Missing Title Paper");
    await page.getByRole("button", { name: "Save record fix" }).click();
    await expect(page.getByText("Draft batch updated").first()).toBeVisible();

    await page.getByRole("button", { name: "Related versions" }).click();
    await expect(page.getByText("Draft batch updated").first()).toBeVisible();

    await page.getByRole("button", { name: "Release to formal screening" }).click();
    await expect(page.getByText(/Released batch:/)).toBeVisible();

    // Verify new study + report group exist in study pool and source provenance saved
    await expect(page.getByLabel("Study pool").getByText("Brand New Release5 VIO Benchmark")).toBeVisible();
    await expect(page.getByLabel("Study pool").getByText("Recovered Missing Title Paper")).toBeVisible();
    await expect(page.getByLabel("Study pool").getByText(/Report group: GRP-P001/).first()).toBeVisible();

    // Import overlapping paper in Run #2 -> links second source without duplicating study!
    await page.locator("#import-search").selectOption({ label: await page.locator("#import-search option").filter({ hasText: /IEEE Xplore · Run #2/ }).innerText() });
    await page.locator("#import-text").fill(
      ["TY  - JOUR", "TI  - Brand New Release5 VIO Benchmark", "AU  - Patel, S.", "PY  - 2025", "DO  - 10.1109/r5.new.2025", "ER  - "].join("\n"),
    );
    await page.getByRole("button", { name: "Preview & check duplicates" }).click();
    await expect(page.getByText("Duplicate DOI")).toBeVisible();
    await page.getByLabel(/Fill missing abstracts/).check();
    await page.getByRole("button", { name: "Import and merge" }).click();
    await expect(page.getByRole("main").getByText(/skipped 1 duplicate/)).toBeVisible();

    const sources = await dbQuery(
      "SELECT src.study_id FROM review_study_sources src JOIN review_studies st ON src.study_id = st.id JOIN library_references r ON st.reference_id = r.id WHERE r.doi = '10.1109/r5.new.2025'",
    );
    expect(sources).toHaveLength(2);
  });

  test("single-reviewer screening: deferred queue, private note isolation, mandatory predefined EC, per-criterion checks & protocol escalation", async ({
    page,
  }) => {
    await dbQuery("UPDATE literature_reviews SET screening_mode='single' WHERE id='review-uav-vio'");
    await login(page, "arif@lab.test");

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"));

    // Save a personal private note
    await page.getByText(/Personal screening note/).first().click();
    await page.getByLabel("Personal screening note").fill("Arif strictly private reading memo");
    await page.getByRole("button", { name: "Save private note" }).click();
    await expect(page.getByText("Personal note saved privately")).toBeVisible();

    // Defer P002 via "Decide later" -> appears in Deferred tab
    await page.getByRole("button", { name: "Decide later" }).first().click();
    await expect(page.getByText("Marked as Maybe (still pending)")).toBeVisible();
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=deferred"));
    await expect(page.getByText("P002")).toBeVisible();

    // Escalate issue in single-reviewer mode (study stays pending)
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"));
    await page.getByText(/Flag \/ escalate issue/).first().click();
    await page.getByLabel("Escalation summary").fill("No existing exclusion criterion covers hybrid simulation benchmarks.");
    await page.getByRole("button", { name: "Send to review queue" }).click();
    await expect(page.getByText(/Escalated .* for review/)).toBeVisible();

    // Move to Conflicts & Escalations tab: researcher sees escalation (read-only), manager (Kamal) resolves it
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    await expect(page.getByText("Protocol escalation").first()).toBeVisible();
    await expect(page.getByText("No existing exclusion criterion covers hybrid simulation benchmarks.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Resolve escalation" })).toHaveCount(0);

    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    await page.getByLabel("Escalation resolution note").fill("Clarified EC2 covers hybrid simulation.");
    await page.getByRole("button", { name: "Resolve escalation" }).click();
    await expect(page.getByText("Escalation resolved.")).toBeVisible();

    await page.context().clearCookies();
    await login(page, "arif@lab.test");

    // Send P002 to full-text and verify free-text alone CANNOT exclude at full-text
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"));
    await page.getByRole("button", { name: "Send to full text" }).first().click();
    await expect(page.getByText(/advanced to full-text screening/)).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft"), { waitUntil: "networkidle" });
    await page.getByLabel("Exclusion / decision note").first().fill("Trying free-text exclusion without EC");
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(
      page.getByRole("alert").filter({ hasText: /requires selecting a predefined exclusion criterion \(EC\)/i }),
    ).toBeVisible();

    // Save a per-criterion IC/EC assessment and retrieval documentation note
    const eligibilityDetails = page.locator("details").filter({ hasText: "Eligibility assessment" }).first();
    await eligibilityDetails.locator("summary").click();
    await eligibilityDetails.locator("select[name='status']").first().selectOption("met");
    await eligibilityDetails.locator("input[name='evidenceLocation']").first().fill("Section 3.1, p. 4");
    await eligibilityDetails.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(page.getByText("Criterion assessment saved")).toBeVisible();

    // Missing PDF / not_retrieved with retrieval documentation stays separate from exclusions in PRISMA
    await page.getByLabel("Full-text status for P002").selectOption("not_retrieved");
    await page.getByLabel("Retrieval documentation for P002").fill("Requested via ILL; no response from authors.");
    await page.getByRole("button", { name: "Save status" }).click();
    await expect(page.getByText("Full-text status updated")).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=prisma"));
    await expect(page.getByRole("link", { name: /Not retrieved:\s*1/i })).toBeVisible();
    // Seeded review-uav-vio has 1 pre-existing excluded_ft study (P003); not_retrieved P002 must NOT increment it.
    await expect(page.getByRole("link", { name: /Excluded \(FT\):\s*1/i })).toBeVisible();

    // Confirm teammate CANNOT see Arif's private note
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft"));
    expect(await page.content()).not.toContain("Arif strictly private reading memo");
  });

  test("dual-blind conflict supports discussion, reviewer consensus (preserving original votes) & mobile layout", async ({
    page,
  }) => {
    // 1. Kamal votes exclude on P002 (Arif already voted include) -> triggers conflict
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"));
    await expect(page.getByText("Independent vote (blinded)")).toBeVisible();
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/Conflict recorded on P002/)).toBeVisible();

    // Check mobile viewport (390px) on conflicts tab — no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Kamal posts a discussion note and proposes consensus
    await page.getByLabel("Discussion note for P002").fill("Let's inspect Section 4 before excluding.");
    await page.getByRole("button", { name: "Post note" }).click();
    await expect(page.getByText("Comment posted")).toBeVisible();

    await page.getByText("Step 1: Propose reviewer consensus").click();
    await page.locator("input[id^='cons-reason-']").fill("Agreed to assess full text together.");
    await page.getByRole("button", { name: "Propose consensus" }).click();
    await expect(page.getByText(/Consensus proposal recorded/)).toBeVisible();

    // Arif confirms consensus -> decision applied, BOTH original votes preserved in DB!
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    await page.getByRole("button", { name: "Confirm consensus" }).click();
    await expect(page.getByText(/Consensus recorded for P002/)).toBeVisible();

    const votes = await dbQuery(
      "SELECT v.vote FROM review_screening_votes v JOIN review_studies s ON v.study_id = s.id WHERE s.review_id='review-uav-vio' AND s.paper_code='P002' AND v.stage='title_abstract'",
    );
    expect(votes).toHaveLength(2);
    expect(votes.map((v) => String(v.vote)).sort()).toEqual(["exclude", "include"]);

    const [st] = await dbQuery(
      "SELECT resolution_method, screening_stage FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    expect(st.resolution_method).toBe("consensus");
    expect(st.screening_stage).toBe("full_text");

    // Different exclusion reasons at full-text -> reason_conflict -> escalate -> refuse without EC -> adjudicate with EC1
    const criteriaRows = await dbQuery(
      "SELECT id, code FROM review_criteria WHERE review_id='review-uav-vio' AND kind='exclusion' ORDER BY code",
    );
    const ec1Id = String(criteriaRows.find((r) => r.code === "EC1")!.id);
    const ec2Id = String(criteriaRows.find((r) => r.code === "EC2")!.id);

    // Arif excludes P002 at full-text with EC1
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft&paper=P002"));
    await page.locator("select[name='criterionId']").first().selectOption(ec1Id);
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/blinded until a second reviewer votes/i)).toBeVisible();

    // Kamal excludes P002 at full-text with EC2 -> reason conflict
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft&paper=P002"));
    await page.locator("select[name='criterionId']").first().selectOption(ec2Id);
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/Exclusion reason conflict on P002/i)).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    await expect(page.getByRole("button", { name: "Reason conflicts (1)" })).toBeVisible();
    await page.getByRole("button", { name: "Escalate to adjudicator" }).click();
    await expect(page.getByText("Awaiting adjudicator")).toBeVisible();

    // Adjudicating excluded_ft without a predefined EC is refused
    await page.locator("select[name='resolution']").last().selectOption("excluded_ft");
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /requires selecting a predefined exclusion criterion \(EC\)/i }),
    ).toBeVisible();

    // Adjudicate with EC1 -> restore preserved draft after rejection, select EC1, finalize with both full-text votes preserved
    await page.getByRole("button", { name: "Restore draft" }).click();
    await page.locator("select[name='criterionId']").last().selectOption(ec1Id);
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(page.getByText("Conflict resolved for P002")).toBeVisible();

    const ftVotes = await dbQuery(
      "SELECT v.vote, v.criterion_id FROM review_screening_votes v JOIN review_studies s ON v.study_id = s.id WHERE s.review_id='review-uav-vio' AND s.paper_code='P002' AND v.stage='full_text'",
    );
    expect(ftVotes).toHaveLength(2);
    const [finalSt] = await dbQuery(
      "SELECT resolution_method, final_decision, exclusion_criterion_id FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P002'",
    );
    expect(finalSt.resolution_method).toBe("adjudication");
    expect(finalSt.final_decision).toBe("excluded_ft");
    expect(finalSt.exclusion_criterion_id).toBe(ec1Id);
  });
});
