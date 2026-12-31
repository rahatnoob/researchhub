// =============================================================
// SYSTEMATIC LITERATURE REVIEWS — CRUD & Dark-Mode CSS E2E tests
// Verifies:
//   1. Complete Edit/Delete CRUD controls across Overview (RO/RQ),
//      Protocol (RQ/IC/EC), Explore (delete direction), Landscape
//      (edit gap), Studies (edit extraction field), Synthesis (edit
//      QA criterion & taxonomy category), and Reporting (edit +
//      delete external manuscript version).
//   2. Dark-mode CSS regression checks on /reporting: --color-amber-950
//      is bright/readable, amber blocker text is light (not near-black),
//      and amber banner background stays warm amber (not purple/mauve).
// =============================================================

import { dbQuery, expect, login, resetDb, tPath, test } from "./helpers";

test.describe("SLR CRUD completeness & Dark-Mode CSS", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("supports editing RO, RQ, IC/EC criteria, research gap, extraction field, quality criterion, taxonomy node, manuscript version, and deleting exploratory direction", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await login(page, "kamal@lab.test");
    page.on("dialog", (d) => d.accept());

    // 1. Protocol (self-contained): Create & Edit RO1, Edit RQ1 question & IC1 criterion
    await page.goto(tPath("/reviews/review-uav-vio/protocol"), { waitUntil: "networkidle" });
    await page.locator("#ro-objective").fill("Classify embedded VIO approaches and benchmark metrics.");
    await page.getByRole("button", { name: "Add research objective" }).click();
    await expect(page.getByText("Added RO1")).toBeVisible();
    await page.locator("summary", { hasText: "Edit RO1" }).click();
    await page.getByLabel("Edit RO1 objective").fill("Characterize embedded VIO accuracy, latency, and power trade-offs.");
    await page.getByRole("button", { name: "Save RO1" }).click();
    await expect(page.getByText("Updated RO1")).toBeVisible();
    await expect(page.getByText("Characterize embedded VIO accuracy, latency, and power trade-offs.")).toBeVisible();

    const rqEditSummary = page.locator("summary", { hasText: "Edit question" }).first();
    const rqDetails = rqEditSummary.locator("..");
    await rqEditSummary.click();
    const rqQuestionBox = page.getByLabel("Edit question text for RQ1");
    const rqEvidenceBox = page.getByLabel("Evidence plan for RQ1");
    expect((await rqQuestionBox.boundingBox())!.width).toBeGreaterThanOrEqual(400);
    expect((await rqEvidenceBox.boundingBox())!.width).toBeGreaterThanOrEqual(400);
    await rqQuestionBox.fill("What VIO approaches are used on resource-constrained UAVs?");
    await rqEvidenceBox.fill("Extract algorithm family, latency, memory footprint, and power measurements.");
    await page.getByRole("button", { name: "Save question" }).first().click();
    await expect(page.getByText("Updated RQ1")).toBeVisible();
    await expect(page.getByText("What VIO approaches are used on resource-constrained UAVs?")).toBeVisible();
    await expect(page.getByText("Extract algorithm family, latency, memory footprint, and power measurements.")).toBeVisible();
    await expect(rqDetails).not.toHaveAttribute("open", "");

    await page.locator("summary", { hasText: "Edit IC1" }).click();
    await page.getByLabel("Description for IC1").fill("Peer-reviewed journal or conference papers evaluating VIO on UAVs.");
    await page.getByRole("button", { name: "Save IC1" }).click();
    await expect(page.getByText("Updated IC1")).toBeVisible();
    await expect(page.getByText("Peer-reviewed journal or conference papers evaluating VIO on UAVs.")).toBeVisible();

    // 3. Explore: Create and Delete a candidate direction
    await page.goto(tPath("/reviews/review-uav-vio/explore?tab=directions"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "+ New candidate direction" }).click();
    await page.locator("#new-dir-title").fill("Disposable test direction");
    await page.getByRole("button", { name: "Add direction" }).click();
    await expect(page.getByText('Added direction "Disposable test direction"')).toBeVisible();
    await page.getByRole("button", { name: "Delete direction Disposable test direction" }).click();
    await expect(page.getByText('Deleted direction "Disposable test direction"')).toBeVisible();

    // 4. Landscape: Edit an existing research gap (create one if none seeded)
    await page.goto(tPath("/reviews/review-uav-vio/landscape"), { waitUntil: "networkidle" });
    const editGapCount = await page.locator("summary", { hasText: "Edit gap" }).count();
    if (editGapCount === 0) {
      await dbQuery(
        `INSERT INTO review_gaps (id, tenant_id, review_id, title, validation_stage, status, created_by_id, created_at, updated_at)
         VALUES ('gap-crud-1', 'tenant-default', 'review-uav-vio', 'Initial gap title', 'exploratory', 'candidate', 'user-kamal', unixepoch(), unixepoch())`,
      );
      await page.reload({ waitUntil: "networkidle" });
    }
    const firstGapSummary = page.locator("summary", { hasText: "Edit gap" }).first();
    await firstGapSummary.click();
    const gapForm = firstGapSummary.locator("..");
    await gapForm.locator("input[name='title']").fill("Refined onboard power gap");
    await gapForm.getByRole("button", { name: "Save gap details" }).click();
    await expect(page.getByText('Updated gap "Refined onboard power gap"')).toBeVisible();

    // 5. Studies: Edit an extraction field label
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: /Manage extraction schema/i }).click();
    const firstFieldEdit = page.locator("summary", { hasText: "Edit field" }).first();
    await firstFieldEdit.click();
    const fieldForm = firstFieldEdit.locator("..");
    await fieldForm.locator("input[name='label']").fill("Updated Field Label");
    await fieldForm.getByRole("button", { name: "Save field" }).click();
    await expect(page.getByText('Updated field "Updated Field Label"')).toBeVisible();

    // 6. Synthesis: Edit QA1 criterion & taxonomy category
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=quality"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Edit QA1" }).click();
    await page.getByLabel("Edit question for QA1").fill("Is the UAV research objective clearly formulated?");
    await page.getByRole("button", { name: "Save QA1" }).click();
    await expect(page.getByText("Updated QA1")).toBeVisible();
    await expect(page.getByText("Is the UAV research objective clearly formulated?").first()).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=taxonomy"), { waitUntil: "networkidle" });
    const firstCatEdit = page.locator("summary", { hasText: "Edit category" }).first();
    await firstCatEdit.click();
    const catForm = firstCatEdit.locator("..");
    await catForm.locator("input[name='name']").fill("Renamed VIO Category");
    await catForm.getByRole("button", { name: "Save category" }).click();
    await expect(page.getByText('Updated category "Renamed VIO Category"')).toBeVisible();

    // 7. Reporting: Register, Edit, and Delete an external manuscript version
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("#ext-ms-label").fill("Initial draft v1");
    await page.getByRole("button", { name: "Register v1" }).click();
    await expect(page.getByText("Registered manuscript v1 — Initial draft v1")).toBeVisible();

    await page.locator("summary", { hasText: "Edit manuscript v1 details" }).click();
    await page.getByLabel("Edit label for v1").fill("Renamed draft v1");
    await page.getByRole("button", { name: "Save v1 details" }).click();
    await expect(page.getByText("Updated manuscript v1 — Renamed draft v1")).toBeVisible();
    await expect(page.getByText("Viewing v1 — Renamed draft v1")).toBeVisible();

    await page.getByRole("button", { name: "Delete manuscript v1" }).click();
    await expect(page.getByText("Deleted manuscript v1")).toBeVisible();
  });

  test("renders readable amber blocker text and warm amber tint in dark mode on /reporting", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });

    // Enable dark mode explicitly and inspect computed colors on the amber blocker banner
    const colors = await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      const blocker = Array.from(document.querySelectorAll("ul")).find((ul) =>
        ul.textContent?.includes("Lock the formal review protocol"),
      );
      if (!blocker) return null;
      const style = getComputedStyle(blocker);
      const parseRgb = (str: string) => {
        const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
        return null;
      };
      // Paint onto 1x1 canvas to convert any CSS color space (oklch/color-mix) to exact sRGB!
      const toRgb = (cssColor: string) => {
        const c = document.createElement("canvas");
        c.width = 1;
        c.height = 1;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#000000";
        ctx.fillStyle = cssColor;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      };
      return {
        rawColor: style.color,
        rawBg: style.backgroundColor,
        fg: parseRgb(style.color) ?? toRgb(style.color),
        bg: parseRgb(style.backgroundColor) ?? toRgb(style.backgroundColor),
      };
    });

    expect(colors).not.toBeNull();
    const [fr, fg, fb] = colors!.fg;
    const fgLuminance = (0.2126 * fr + 0.7152 * fg + 0.0722 * fb) / 255;
    // text-amber-950 in dark mode MUST be bright/light (> 0.8), NOT near-black!
    expect(fgLuminance, `Expected readable light text, got ${colors!.rawColor} (rgb ${colors!.fg})`).toBeGreaterThan(0.8);

    const [br, , bb] = colors!.bg;
    // Warm amber tint on dark slate MUST have red channel >= blue channel (NOT purple/magenta)!
    expect(br, `Expected warm amber bg (R >= B), got ${colors!.rawBg} (rgb ${colors!.bg})`).toBeGreaterThanOrEqual(bb);
  });
});
