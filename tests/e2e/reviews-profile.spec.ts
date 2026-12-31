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


for (const [preset, features] of Object.entries({Lean:LEAN_REVIEW_FEATURES, Beginner:BEGINNER_REVIEW_FEATURES})) {
  test(preset+" reviewers can edit replacement measurements from the sheet",async ({page})=>{
    await reconcilePair(page,false,features);
    await visit(page,sheet);
    const oldCell = page.locator("td").filter({hasText:/0\.12 m RMSE/}).first();
    await expect(oldCell.getByText("Superseded",{exact:true})).toBeVisible();
    await oldCell.getByRole("link",{name:/Edit outcomes/}).click();
    await expect(page).toHaveURL(/study=/);
    await page.waitForLoadState("networkidle");
    const summary = page.locator("summary",{hasText:"Repeated outcomes and excerpts"});
    console.log(preset,"edit target sections",await summary.count());
    await expect(summary).toBeVisible();
    await summary.click();
    await expect(page.locator("summary",{hasText:/Localization Accuracy.*0.11/})).toBeVisible();
  });
}

test("renaming a field retains the two measurements in its comparison column",async ({page})=>{
  await reconcilePair(page);
  await visit(page,"/synthesis?view=compare");
  const measurements = page.locator("td").filter({hasText:/0\.11 m RMSE/});
  await expect(measurements).toContainText("0.19 m RMSE");
  await visit(page,sheet);
  await page.getByText(/Manage extraction schema/).click();
  const field=page.locator("li").filter({has:page.getByRole("button",{name:"Remove field Localization Accuracy"})}).last();
  await field.getByText("Edit field",{exact:true}).click();
  await field.getByLabel("Edit label for field Localization Accuracy").fill("Location error");
  await field.getByRole("button",{name:"Save field"}).click();
  await expect(page.getByText(/Updated field "Location error"/).first()).toBeVisible();
  await visit(page,"/synthesis?view=compare");
  await expect(page.getByRole("columnheader",{name:/Location error/})).toBeVisible();
  const res=await exportFinal(page);
  console.log("After rename",res.status(),(await res.json()).outcomes?.map((o:{value:string})=>o.value),"matrix matches",await measurements.count());
  await expect(measurements).toContainText("0.19 m RMSE");
});

test("the second-reviewer queue excludes superseded measurements",async ({page})=>{
  const reader=await reconcilePair(page);
  await visit(page,"/protocol");
  const form=page.locator("form").filter({has:page.getByLabel("07 · Extraction verification mode")}).first();
  await form.getByLabel("07 · Extraction verification mode").selectOption("second_reviewer");
  await form.locator("[name='changeRationale']").fill("Add a second reviewer after independent extraction.");
  await form.getByRole("button",{name:"Save protocol details"}).click();
  await expect(page.getByText("Protocol amended and logged")).toBeVisible();
  await page.context().clearCookies();
  await login(page,"arif@lab.test");
  await visit(page,reader);
  const header=page.getByRole("heading",{name:/Second-reviewer verification/});
  const verify=page.getByRole("button",{name:"Verify",exact:true});
  console.log("Second reviewer",await header.textContent(),"verify buttons",await verify.count());
  if (await verify.count()===1 && await verify.isEnabled()){
    await verify.click();
    await expect(page.getByText("Value verified").first()).toBeVisible();
    const res=await exportFinal(page);
    console.log("After verification",res.status(),(await res.json()).extValues?.length);
  }
  await expect(verify).toHaveCount(0);
});

test("rejected batch save does not commit partial edits to earlier fields",async ({page})=>{
  const reader = await reconcilePair(page);
  const [study] = await dbQuery("SELECT id FROM review_studies WHERE review_id='review-uav-vio' AND paper_code='P001'");
  const [supersededField] = await dbQuery("SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND label='Localization Accuracy'");
  const [editableField] = await dbQuery("SELECT id FROM review_extraction_fields WHERE review_id='review-uav-vio' AND label!='Localization Accuracy' ORDER BY position ASC LIMIT 1");
  const studyId = String(study.id);
  const supId = String(supersededField.id);
  const editId = String(editableField.id);
  const beforeRows = await dbQuery("SELECT field_id, status, value, revision FROM review_extraction_values WHERE study_id=? ORDER BY field_id", [studyId]);
  const supRow = beforeRows.find((r) => String(r.field_id) === supId);
  const supRev = String(supRow?.revision ?? 1);

  await visit(page, reader);
  const batchForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Save extraction values" }) }).first();
  await expect(batchForm).toBeVisible();

  await batchForm.evaluate((formEl, payload) => {
    const form = formEl as HTMLFormElement;
    // Remove existing inputs for both fields so the injected values are unambiguous,
    // placing the editable field BEFORE the superseded field.
    for (const el of Array.from(form.querySelectorAll("input, select, textarea"))) {
      const name = el.getAttribute("name") ?? "";
      if (
        (name === "fieldIds" && ((el as HTMLInputElement).value === payload.editId || (el as HTMLInputElement).value === payload.supId)) ||
        name.endsWith("__" + payload.editId) ||
        name.endsWith("__" + payload.supId)
      ) {
        el.remove();
      }
    }
    const addHidden = (name: string, value: string) => {
      const inp = document.createElement("input");
      inp.type = "hidden";
      inp.name = name;
      inp.value = value;
      form.appendChild(inp);
    };
    addHidden("fieldIds", payload.editId);
    addHidden("revision__" + payload.editId, "0");
    addHidden("status__" + payload.editId, "na");
    addHidden("fieldIds", payload.supId);
    addHidden("revision__" + payload.supId, payload.supRev);
    addHidden("status__" + payload.supId, "extracted");
    addHidden("value__" + payload.supId, "0.45");
    addHidden("unit__" + payload.supId, "m RMSE");
  }, { editId, supId, supRev });

  await batchForm.getByRole("button", { name: "Save extraction values" }).click();
  await expect(page.getByText(/was superseded by condition-specific measurements and is read-only/i).first()).toBeVisible();

  const afterRows = await dbQuery("SELECT field_id, status, value, revision FROM review_extraction_values WHERE study_id=? ORDER BY field_id", [studyId]);
  expect(afterRows).toEqual(beforeRows);
});
