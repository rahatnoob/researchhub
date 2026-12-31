import type { Page } from "@playwright/test";
import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

const review = "/reviews/review-uav-vio";
const exportFinal = (page: Page) => page.request.get(tApi(review + "/export?format=json&purpose=final"));
const visit = (page: Page, path: string) => page.goto(tPath(review + path), { waitUntil: "networkidle" });
const sheet = "/studies?sheet=extraction&pool=included";

async function reconcilePair(page: Page, pilot = false) {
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

test("deleting the field cannot release ungraduated pilot outcomes",async ({page})=>{
  await reconcilePair(page,true);
  await visit(page,sheet);
  await page.getByText(/Manage extraction schema/).click();
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"Remove field Localization Accuracy"}).click();
  await expect(page.getByText(/Removed field|Field removed/i).first()).toBeVisible();
  const res=await exportFinal(page);
  const data=await res.json();
  console.log("TRACE field deletion",res.status(),data.outcomes?.map((o:{value:string})=>o.value));
  if (res.ok()) expect(data.outcomes.filter((o:{metric:string})=>o.metric==="Localization Accuracy")).toHaveLength(0);
  else expect(res.status()).toBe(409);
});

test("removing the only cited measurement requires the researcher to replace the citation",async ({page})=>{
  const reader=await reconcilePair(page);
  await visit(page,"/synthesis?view=answers");
  await page.getByText("Add structured finding for RQ1").click();
  const form=page.locator("details").filter({hasText:"Add structured finding for RQ1"}).first();
  await form.getByLabel("Finding title").fill("Accuracy on EuRoC");
  await form.getByLabel("Finding statement").fill("The error was 0.11 m on EuRoC.");
  await form.getByLabel(/EuRoC MH01/).check();
  await form.getByRole("button",{name:"Add finding to RQ1"}).click();
  await expect(page.getByText(/Added finding "Accuracy on EuRoC"/)).toBeVisible();
  await visit(page,reader);
  await page.locator("summary",{hasText:/Repeated outcomes and excerpts/}).click();
  await page.locator("summary",{hasText:/Localization Accuracy.*0.11/}).click();
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"Remove measurement"}).click();
  await expect(page.getByText("Repeated outcomes and excerpts (1)")).toBeVisible();
  expect((await exportFinal(page)).status()).toBe(409);
  await visit(page,"/synthesis?view=answers");
  const card=page.locator("div[id^='finding-']").filter({hasText:"Accuracy on EuRoC"}).first();
  await card.getByRole("button",{name:"Confirm finding still holds"}).click();
  await expect(page.getByText(/impact review cleared|Cannot confirm|Link at least one/i).first()).toBeVisible();
  const res=await exportFinal(page);
  const data=await res.json();
  console.log("TRACE outcome deletion",res.status(),JSON.stringify(data.findingSources?.map((s:{outcomeId:string|null;citedValueSnapshot:string})=>[s.outcomeId,s.citedValueSnapshot])));
  expect(res.status()).toBe(409);
});

test("included-study statistics exclude the superseded measurement",async ({page})=>{
  await reconcilePair(page);
  await visit(page,"/synthesis?view=compare");
  const stats=page.locator("p").filter({hasText:/Localization Accuracy.*EuRoC MH01.*mean/});
  console.log("TRACE statistics",await stats.allTextContents());
  await expect(stats).toContainText("n=1");
  await expect(stats).toContainText("mean 0.11");
});

test("superseded extraction cells are read-only and link to active outcomes for edits",async ({page})=>{
  await reconcilePair(page);
  await visit(page,"/protocol");
  const form=page.locator("form").filter({has: page.getByLabel("07 · Extraction verification mode")}).first();
  await form.getByLabel("07 · Extraction verification mode").selectOption("single");
  await form.locator("[name='changeRationale']").fill("Switching to single mode after reconciliation.");
  await form.getByRole("button",{name:"Save protocol details"}).click();
  await expect(page.getByText("Protocol amended and logged")).toBeVisible();
  await visit(page,sheet);
  const supersededCell = page.locator("td").filter({hasText:/0\.12 m RMSE/}).first();
  await expect(supersededCell.getByText("Superseded", { exact: true })).toBeVisible();
  const editOutcomesLink = supersededCell.getByRole("link", { name: /Edit outcomes/ });
  await expect(editOutcomesLink).toBeVisible();
  await expect(supersededCell.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await editOutcomesLink.click();
  await page.waitForLoadState("networkidle");
  await page.locator("summary",{hasText:/Repeated outcomes and excerpts/}).click();
  const outcomeDetail = page.locator("details details").filter({ has: page.locator("summary", { hasText: /Localization Accuracy.*0\.11.*EuRoC MH01/ }) }).first();
  await outcomeDetail.locator("> summary").click();
  await outcomeDetail.getByLabel("Measurement", { exact: true }).fill("0.45");
  await outcomeDetail.getByRole("button", { name: "Update measurement" }).click();
  await expect(page.getByText(/0\.45 m RMSE/).first()).toBeVisible();
  const res = await exportFinal(page);
  expect(res.status()).toBe(200);
  const data = await res.json();
  expect(data.extValues.map((e: { value: string }) => e.value)).not.toContain("0.12");
  expect(data.outcomes.map((o: { value: string }) => o.value)).toContain("0.45");
});
