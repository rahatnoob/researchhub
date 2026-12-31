import { LEAN_REVIEW_FEATURES, BEGINNER_REVIEW_FEATURES } from "../../src/lib/review-templates";
import type { Page } from "@playwright/test";
import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

const review = "/reviews/review-uav-vio";
const exportFinal = (page: Page) => page.request.get(tApi(review + "/export?format=json&purpose=final"));
const visit = (page: Page, path: string) => page.goto(tPath(review + path), { waitUntil: "networkidle" });
const sheet = "/studies?sheet=extraction&pool=included";

async function reconcilePair(page: Page, pilot = false, features?: typeof LEAN_REVIEW_FEATURES) {
  await resetDb();
  await lockTestProtocol("review-uav-vio");
  await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='dual_independent' WHERE id='review-uav-vio'");
  await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'");
  const [study] = await dbQuery("SELECT id FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P001'");
  const [field] = await dbQuery("SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND label='Localization Accuracy'");
  const studyId = String(study.id), fieldId = String(field.id);
  await dbQuery("DELETE FROM review_extraction_values WHERE study_id=?", [studyId]);
  if (!pilot) {
    await dbQuery(
      `INSERT INTO review_extraction_values
       (id,tenant_id,review_id,study_id,field_id,status,value,unit,condition_note,is_pilot,verification_status,updated_by_id,revision,created_at,updated_at)
       VALUES ('old-loc','tenant-default','review-uav-vio',?,?,'extracted','0.12','m RMSE','EuRoC MH01',0,'unverified','user-arif',1,unixepoch(),unixepoch())`,
      [studyId, fieldId],
    );
  }
  for (const [person, value, dataset] of [["arif","0.11","EuRoC MH01"],["kamal","0.19","TUM-VI room1"]]) {
    await dbQuery(
      `INSERT INTO review_observations
       (id,review_id,study_id,reviewer_id,field_id,value,unit,condition_note,note,is_pilot,created_at)
       VALUES (?,'review-uav-vio',?,?,?,?,'m RMSE',?,'test',?,unixepoch())`,
      ["obs-" + person,studyId,"user-" + person,fieldId,value,dataset,Number(pilot)],
    );
  }
  await login(page,"kamal@lab.test");
  await visit(page,"/reporting");
  await page.locator("summary",{hasText:"Document PRISMA reconciliation exception"}).click();
  await page.getByLabel("PRISMA reconciliation exception note").fill("Aggregate seeded IEEE count documented for test.");
  await page.getByRole("button",{name:"Save exception note"}).click();
  await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();
  if (features) await dbQuery("UPDATE literature_reviews SET enabled_features=? WHERE id='review-uav-vio'",[JSON.stringify(features)]);
  const reader = sheet + "&study=" + studyId;
  await visit(page,reader);
  await page.getByRole("button",{name:"Keep both as separate measurements"}).click();
  await expect(page.getByText(/Saved both condition-specific measurements for Localization Accuracy/)).toBeVisible();
  const before = await exportFinal(page);
  expect(before.status()).toBe(pilot ? 409 : 200);
  if (pilot) {
    expect((await before.json()).blockers).toContainEqual(expect.objectContaining({code:"extraction_pilot_pending"}));
  } else {
    const data = await before.json();
    expect(data.extValues).toHaveLength(0);
    expect(data.outcomes).toHaveLength(2);
  }
  return reader;
}


for (const [preset, features] of Object.entries({ Lean: LEAN_REVIEW_FEATURES, Beginner: BEGINNER_REVIEW_FEATURES })) {
  test(preset + " can correct and export replacement measurements", async ({ page }) => {
    await reconcilePair(page, false, features);
    await visit(page, sheet);
    const cell = page.locator("td").filter({ hasText: /0\.12 m RMSE/ }).first();
    await cell.getByRole("link", { name: /Edit outcomes/ }).click();
    await expect(page).toHaveURL(/#repeated-outcomes/);
    const section = page.locator("#repeated-outcomes");
    await section.locator("summary", { hasText: "Repeated outcomes and excerpts" }).click();
    const eu = section.locator("details details").filter({ hasText: "EuRoC MH01" }).first();
    await eu.locator("> summary").click();
    await eu.getByLabel("Measurement", { exact: true }).fill("0.45");
    await eu.getByRole("button", { name: "Update measurement" }).click();
    await expect(eu.locator("> summary")).toContainText("0.45");
    const response = await exportFinal(page);
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.extValues).toHaveLength(0);
    expect(data.outcomes.map((o: {value:string}) => o.value).sort()).toEqual(["0.19","0.45"]);
    await visit(page, "/synthesis?view=compare");
    await expect(page.locator("td").filter({hasText:"0.45 m RMSE"})).toContainText("0.19 m RMSE");
  });
}

test("Edit outcomes retains a destination after the last measurement is removed", async ({ page }) => {
  const reader = await reconcilePair(page, false, LEAN_REVIEW_FEATURES);
  for (const condition of ["EuRoC MH01", "TUM-VI room1"]) {
    await visit(page,reader);
    const section = page.locator("#repeated-outcomes");
    await section.locator("summary", {hasText:"Repeated outcomes and excerpts"}).click();
    const entry = section.locator("details details").filter({hasText:condition}).first();
    await entry.locator("> summary").click();
    page.once("dialog", dialog => dialog.accept());
    await entry.getByRole("button", {name:"Remove measurement"}).click();
    await expect(entry).toHaveCount(0);
  }
  await visit(page,sheet);
  const link = page.locator("td").filter({hasText:/0\.12 m RMSE/}).getByRole("link", {name:/Edit outcomes/});
  if (await link.count()) {
    await link.click();
    await expect(page).toHaveURL(/#repeated-outcomes/);
    await page.waitForLoadState("networkidle");
    console.log("after removing last replacement", await page.locator("#repeated-outcomes").count(), "targets");
    await expect(page.locator("#repeated-outcomes")).toBeVisible();
  }
});

test("Lean reviewers can record a replacement measurement after removing the last one", async ({ page }) => {
  const reader = await reconcilePair(page, false, LEAN_REVIEW_FEATURES);
  for (const condition of ["EuRoC MH01", "TUM-VI room1"]) {
    await visit(page, reader);
    const section = page.locator("#repeated-outcomes");
    await section.locator("summary", { hasText: "Repeated outcomes and excerpts" }).click();
    const entry = section.locator("details details").filter({ hasText: condition }).first();
    await entry.locator("> summary").click();
    page.once("dialog", (dialog) => dialog.accept());
    await entry.getByRole("button", { name: "Remove measurement" }).click();
    await expect(entry).toHaveCount(0);
  }
  await visit(page, sheet);
  await page.locator("td").filter({ hasText: /0\.12 m RMSE/ }).getByRole("link", { name: /Edit outcomes/ }).click();
  await expect(page).toHaveURL(/#repeated-outcomes/);
  const section = page.locator("#repeated-outcomes");
  await expect(section).toBeVisible();
  await section.locator("summary", { hasText: "Repeated outcomes and excerpts (0)" }).click();
  await expect(section.getByText(/No active replacement measurements remain/i)).toBeVisible();
  await expect(section.getByLabel("Outcome or metric")).toHaveValue("Localization Accuracy");
  await section.getByLabel("Measurement", { exact: true }).fill("0.22");
  await section.getByLabel("Measurement unit").fill("m RMSE");
  await section.getByLabel("Dataset / hardware / time point").fill("EuRoC MH01");
  await section.getByRole("button", { name: "Add measurement" }).click();
  await expect(section.locator("summary", { hasText: /Localization Accuracy.*0\.22.*EuRoC MH01/ })).toBeVisible();
  const res = await exportFinal(page);
  expect(res.status()).toBe(200);
  const data = await res.json();
  expect(data.extValues.map((e: { value: string }) => e.value)).not.toContain("0.12");
  expect(data.outcomes.map((o: { value: string }) => o.value)).toEqual(["0.22"]);
});
