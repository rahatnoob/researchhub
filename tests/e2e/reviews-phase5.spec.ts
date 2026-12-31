import {lockTestProtocol} from "./helpers";
// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Phase 5) — E2E tests
// Covers private study PDF upload/magic-bytes/download/isolation,
// OpenAlex citation snowballing (mock mode) + dedup + lineage,
// @mention comments on reviews & studies, and supervisor SLR
// dashboard attention card.
// =============================================================

import { expect, login, resetDb, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Phase 5)", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("uploads/validates/downloads private study PDFs and isolates cross-tenant access", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=inventory"));

    // Open reader for P001
    await page.getByRole("row", { name: /VINS-Mono/ }).getByRole("link", { name: "4-Pass Read", exact: true }).click();
    await expect(page.getByText("Private study PDF")).toBeVisible();

    const fileInput = page.locator('input[type="file"][name="file"]');
    const uploadBtn = page.getByRole("button", { name: "Upload PDF", exact: true });

    // Reject spoofed non-PDF bytes
    await fileInput.setInputFiles({
      name: "fake.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("NOT_A_REAL_PDF_FILE"),
    });
    await uploadBtn.click();
    await expect(page.getByRole("alert").filter({ hasText: "Only valid PDF files are accepted." })).toBeVisible();

    // Upload valid minimal PDF bytes
    const validPdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await fileInput.setInputFiles({
      name: "vins-mono.pdf",
      mimeType: "application/pdf",
      buffer: validPdf,
    });
    await uploadBtn.click();
    await expect(page.getByText("Uploaded PDF for P001")).toBeVisible();

    // Verify PDF download link inside reader and badge in Sheet 1
    const dlLink = page.getByRole("link", { name: /Download PDF \(vins-mono\.pdf\)/ });
    await expect(dlLink).toBeVisible();
    const pdfHref = await dlLink.getAttribute("href");
    expect(pdfHref).toBeTruthy();

    await expect(page.getByRole("row", { name: /VINS-Mono/ }).getByRole("link", { name: "PDF", exact: true })).toBeVisible();

    // Verify download headers
    const dlRes = await page.request.get(pdfHref!);
    expect(dlRes.status()).toBe(200);
    expect(dlRes.headers()["content-type"]).toContain("application/pdf");
    expect(dlRes.headers()["content-security-policy"]).toContain("sandbox");
    expect(dlRes.headers()["x-content-type-options"]).toBe("nosniff");
    expect(dlRes.headers()["cache-control"]).toContain("private");

    // Cross-tenant isolation: bio-admin cannot read default tenant's PDF or fake path under bio-lab
    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    const crossTenant = await page.request.get(pdfHref!);
    expect([403, 404]).toContain(crossTenant.status());
    const bioMismatch = await page.request.get(pdfHref!.replace("/api/t/default/", "/api/t/bio-lab/"));
    expect(bioMismatch.status()).toBe(404);
  });

  test("discovers backward citations via OpenAlex mock, deduplicates OKVIS, and preserves lineage", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/searches"));

    await expect(page.getByRole("heading", { name: /Citation snowballing via OpenAlex/ })).toBeVisible();

    // Select seeded P001 (VINS-Mono, DOI 10.1109/TRO.2018.2853729)
    const p001Value = await page.locator("#oa-seed-study option").filter({ hasText: /^P001:/ }).getAttribute("value");
    expect(p001Value).toBeTruthy();
    await page.locator("#oa-seed-study").selectOption(p001Value!);
    await expect(page.locator("#oa-doi")).toHaveValue("10.1109/TRO.2018.2853729");
    await page.locator("#oa-direction").selectOption("backward");
    await page.getByRole("button", { name: "Discover via OpenAlex" }).click();

    // Mock backward list has 1 duplicate (OKVIS) and 1 new (MSCKF)
    const results = page.getByLabel("OpenAlex citation results");
    await expect(results).toBeVisible();
    await expect(results.getByText("Keyframe-Based Visual-Inertial Odometry Using Nonlinear Optimization")).toBeVisible();
    await expect(results.getByText("Duplicate DOI")).toBeVisible();
    await expect(results.getByText("A Multi-State Constraint Kalman Filter for Vision-aided Inertial Navigation")).toBeVisible();
    await expect(results.getByText("New", { exact: true })).toBeVisible();

    // Only the 1 fresh record should be auto-selected; import it
    await page.getByRole("button", { name: "Import selected (1)" }).click();
    await expect(page.getByRole("main").getByText("Imported 1 citation via OpenAlex.")).toBeVisible();

    // Verify provenance on Studies & Extraction inventory sheet
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=inventory"));
    const msckfRow = page.getByRole("row", { name: /Multi-State Constraint Kalman Filter/ });
    await expect(msckfRow).toBeVisible();
    await expect(msckfRow.getByText(/Backward citation/)).toBeVisible();
    await expect(msckfRow.getByText(/Seeded from P001/)).toBeVisible();
  });

  test("posts @mention comments on review & study and renders supervisor SLR dashboard card", async ({ page }) => {
    await login(page, "arif@lab.test");

    // Seeded review comment should appear on the review overview
    await page.goto(tPath("/reviews/review-uav-vio"));
    await expect(page.getByText("please verify energy reporting columns for P001")).toBeVisible();

    // Post a new review-level comment mentioning Dr. Kamal Hossain
    await page.getByLabel("Add a comment").fill("@[Dr. Kamal Hossain] Updated protocol notes for review.");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect(page.getByText("Updated protocol notes for review.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Updated protocol notes for review.")).toBeVisible();

    // Post a study-level comment on P001 inside the tracker
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=inventory"));
    await page.getByRole("row", { name: /VINS-Mono/ }).getByRole("link", { name: "4-Pass Read", exact: true }).click();
    await page.getByLabel("Add a comment").fill("Double-check Table II latency unit on P001.");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect(page.getByText("Double-check Table II latency unit on P001.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Double-check Table II latency unit on P001.")).toBeVisible();

    // Verify supervisor dashboard SLR stat & attention card
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/dashboard"));
    await expect(page.getByText("SLR reviews")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Systematic reviews needing attention" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Visual-Inertial Odometry for Resource-Constrained UAV Navigation/ })).toBeVisible();
  });
});
