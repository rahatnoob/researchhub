// =============================================================
// SEED SCRIPT — fills the database with realistic sample data.
// Run with:  npm run db:seed
// Safe to run again: it wipes the old sample data first.
// =============================================================

import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "./index";
import * as s from "./schema";
import { removeFolder, saveFile } from "../lib/storage";
import { DEMO_ADMIN_TOTP_SECRET } from "../lib/demo";
import { encryptTotpSecret } from "../lib/totp";

// SAFETY CHECK: the seed DELETES everything first. It must never run against
// the live (Turso) database, so it refuses any DATABASE_URL that isn't a
// local "file:" database.
const databaseUrl = process.env.DATABASE_URL ?? "file:local.db";
if (!databaseUrl.startsWith("file:")) {
  console.error("❌ Refusing to seed: DATABASE_URL is not a local file: database.");
  console.error("   The seed wipes all data, so it only runs on local.db / test.db.");
  process.exit(1);
}
// Same for files: never wipe the live Blob store
delete process.env.BLOB_READ_WRITE_TOKEN;

// A tiny but VALID one-page PDF with a line of text, so the demo
// "Download" links open a real file. (Byte offsets in the "xref"
// table must be exact, so we build the file piece by piece.)
function makePdf(text: string) {
  const safe = text.replace(/[()\\]/g, "");
  const stream = `BT /F1 18 Tf 72 720 Td (${safe}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

// Dates relative to "today", so deadlines always look upcoming
const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (n: number) => new Date(Date.now() + n * DAY);

async function main() {
  console.log("🧹 Clearing old data...");
  // Demo users have fixed ids so a reseed doesn't log them out.
  // The login cookie also points at a row in `sessions`, so keep those rows
  // (demo users only) and put them back after the users are recreated.
  const keptSessions = (await db.select().from(s.sessions)).filter((row) => row.userId.startsWith("user-"));
  // Delete children before parents so foreign keys don't complain
  await db.delete(s.appSettings);
  await db.delete(s.emailOutbox);
  await db.delete(s.emailTokens);
  await db.delete(s.recoveryCodes);
  await db.delete(s.sessions);
  await db.delete(s.securityEvents);
  await db.delete(s.loginAttempts);
  await db.delete(s.rateLimits);
  await db.delete(s.activityLogs);
  await db.delete(s.notifications);
  await db.delete(s.submissionReferences);
  await db.delete(s.projectReferences);
  await db.delete(s.libraryReferences);
  await db.delete(s.taskAttachments);
  await db.delete(s.taskChecklistItems);
  await db.delete(s.pushOutbox);
  await db.delete(s.pushSubscriptions);
  await db.delete(s.commentMentions);
  await db.delete(s.comments);
  await db.delete(s.reviewDecisions);
  await db.delete(s.manuscriptVersions);
  await db.delete(s.submissionAuthors);
  await db.delete(s.submissions);
  await db.delete(s.venues);
  await db.delete(s.tasks);
  await db.delete(s.milestones);
  await db.delete(s.projectMembers);
  await db.delete(s.projects);
  await db.delete(s.groupInvites);
  await db.delete(s.groupMembers);
  await db.delete(s.researchGroups);
  await db.delete(s.users);

  // ---------- USERS ----------
  console.log("👤 Creating users...");
  const passwordHash = await bcrypt.hash("password123", 10); // same demo password for all
  const dept = "Department of Computer Science and Engineering";
  const emailVerifiedAt = new Date(); // demo accounts count as verified
  const adminTwoStep = { totpSecret: encryptTotpSecret(DEMO_ADMIN_TOTP_SECRET), totpEnabledAt: new Date() };

  // Fixed ids (not random) so reseeding doesn't log everyone out:
  // the login cookie stores the user id, and these ids stay the same.
  const [admin, kamal, nusrat, arif, sadia, tanvir, mim] = await db
    .insert(s.users)
    .values([
      { id: "user-admin", name: "Lab Admin", email: "admin@lab.test", role: "admin", designation: "Research Office", department: dept, passwordHash, emailVerifiedAt, ...adminTwoStep },
      { id: "user-kamal", name: "Dr. Kamal Hossain", email: "kamal@lab.test", role: "supervisor", designation: "Associate Professor", department: dept, passwordHash, emailVerifiedAt },
      { id: "user-nusrat", name: "Dr. Nusrat Jahan", email: "nusrat@lab.test", role: "supervisor", designation: "Assistant Professor", department: dept, passwordHash, emailVerifiedAt },
      { id: "user-arif", name: "Arif Hasan", email: "arif@lab.test", role: "researcher", designation: "MSc Student", department: dept, passwordHash, emailVerifiedAt },
      { id: "user-sadia", name: "Sadia Islam", email: "sadia@lab.test", role: "researcher", designation: "BSc Thesis Student", department: dept, passwordHash, emailVerifiedAt },
      { id: "user-tanvir", name: "Tanvir Ahmed", email: "tanvir@lab.test", role: "researcher", designation: "Research Assistant", department: dept, passwordHash, emailVerifiedAt },
      { id: "user-mim", name: "Mim Akter", email: "mim@lab.test", role: "researcher", designation: "BSc Thesis Student", department: dept, passwordHash, emailVerifiedAt },
    ])
    .returning();
  if (keptSessions.length) await db.insert(s.sessions).values(keptSessions);

  // ---------- GROUPS ----------
  console.log("👥 Creating research groups...");
  const [netsec, ai] = await db
    .insert(s.researchGroups)
    .values([
      { name: "Network Security Lab", description: "Intrusion detection, IoT security and secure networking.", supervisorId: kamal.id },
      { name: "Applied AI Lab", description: "NLP and machine learning for Bangla language and social good.", supervisorId: nusrat.id },
    ])
    .returning();

  await db.insert(s.groupMembers).values([
    { groupId: netsec.id, userId: kamal.id, role: "lead" },
    { groupId: netsec.id, userId: arif.id },
    { groupId: netsec.id, userId: tanvir.id },
    { groupId: ai.id, userId: nusrat.id, role: "lead" },
    { groupId: ai.id, userId: sadia.id },
    { groupId: ai.id, userId: mim.id },
    { groupId: ai.id, userId: tanvir.id }, // Tanvir works in both labs
  ]);

  await db.insert(s.groupInvites).values([
    { groupId: netsec.id, email: "newstudent@lab.test", invitedById: kamal.id },
    // Sadia (already in Applied AI Lab) is invited to Network Security Lab: log in as her to test "Accept"
    { groupId: netsec.id, email: "sadia@lab.test", invitedById: kamal.id },
  ]);

  // ---------- PROJECTS ----------
  // ---------- LAB SETTINGS (Admin → Settings) ----------
  await db.insert(s.appSettings).values({
    id: 1,
    labName: "ResearchHub",
    labDescription: "Department of Computer Science & Engineering",
    registrationMode: "open",
    allowedDomains: [],
    venueTypes: ["journal", "conference"],
    researchAreas: ["Network security", "Machine learning", "Natural language processing"],
    deadlineWarningDays: 30,
  });

  console.log("📁 Creating projects, milestones and tasks...");
  const [ids, fakeNews, botnet] = await db
    .insert(s.projects)
    .values([
      {
        groupId: netsec.id,
        title: "IoT Intrusion Detection with Federated Learning",
        description: "Privacy-preserving intrusion detection for smart-home IoT devices.",
        status: "active",
        researchArea: "Network security",
        startDate: daysFromNow(-60),
        endDate: daysFromNow(120),
        createdById: kamal.id,
      },
      {
        groupId: ai.id,
        title: "Bangla Fake News Detection with LLMs",
        description: "Fine-tuning multilingual language models to detect misinformation in Bangla news.",
        status: "active",
        researchArea: "Natural language processing",
        startDate: daysFromNow(-30),
        endDate: daysFromNow(150),
        createdById: nusrat.id,
      },
      {
        groupId: netsec.id,
        title: "Botnet Traffic Dataset Survey",
        description: "Survey of public botnet datasets and their limitations.",
        status: "planning",
        createdById: kamal.id,
      },
    ])
    .returning();

  await db.insert(s.projectMembers).values([
    { projectId: ids.id, userId: kamal.id },
    { projectId: ids.id, userId: arif.id },
    { projectId: ids.id, userId: tanvir.id },
    { projectId: fakeNews.id, userId: nusrat.id },
    { projectId: fakeNews.id, userId: sadia.id },
    { projectId: fakeNews.id, userId: mim.id },
    { projectId: botnet.id, userId: kamal.id },
    { projectId: botnet.id, userId: tanvir.id },
  ]);

  const [idsM1, idsM2, , fnM1, fnM2] = await db
    .insert(s.milestones)
    .values([
      { projectId: ids.id, title: "Literature review", dueDate: daysFromNow(-20), completed: true },
      { projectId: ids.id, title: "Baseline experiments", dueDate: daysFromNow(10) },
      { projectId: ids.id, title: "Paper draft", dueDate: daysFromNow(45) },
      { projectId: fakeNews.id, title: "Dataset collection", dueDate: daysFromNow(5) },
      { projectId: fakeNews.id, title: "Model fine-tuning", dueDate: daysFromNow(40) },
    ])
    .returning();

  const insertedTasks = await db
    .insert(s.tasks)
    .values([
      // IoT IDS project
      { projectId: ids.id, milestoneId: idsM1.id, title: "Summarise 20 related papers", status: "done", priority: "medium", assigneeId: arif.id, createdById: kamal.id, dueDate: daysFromNow(-22), position: 0, completedAt: daysFromNow(-24) },
      { projectId: ids.id, milestoneId: idsM2.id, title: "Preprocess CIC-IoT-2023 dataset", status: "in_review", priority: "high", assigneeId: arif.id, createdById: kamal.id, startDate: daysFromNow(-12), dueDate: daysFromNow(2), position: 0 },
      { projectId: ids.id, milestoneId: idsM2.id, title: "Set up Flower federated learning framework", status: "in_progress", priority: "high", assigneeId: tanvir.id, createdById: kamal.id, startDate: daysFromNow(-4), dueDate: daysFromNow(6), position: 0 },
      { projectId: ids.id, milestoneId: idsM2.id, title: "Train centralised CNN baseline", status: "todo", priority: "medium", assigneeId: arif.id, createdById: kamal.id, dueDate: daysFromNow(9), position: 0 },
      { projectId: ids.id, title: "Draft methodology section", status: "todo", priority: "low", assigneeId: arif.id, createdById: kamal.id, dueDate: daysFromNow(30), position: 1 },
      // Fake news project
      { projectId: fakeNews.id, milestoneId: fnM1.id, title: "Scrape 5,000 news articles", status: "in_progress", priority: "high", assigneeId: sadia.id, createdById: nusrat.id, dueDate: daysFromNow(3), position: 0 },
      { projectId: fakeNews.id, milestoneId: fnM1.id, title: "Write annotation guidelines", status: "done", priority: "medium", assigneeId: mim.id, createdById: nusrat.id, dueDate: daysFromNow(-5), position: 0, completedAt: daysFromNow(-6) },
      { projectId: fakeNews.id, milestoneId: fnM1.id, title: "Label 1,000 articles", status: "todo", priority: "high", assigneeId: mim.id, createdById: nusrat.id, dueDate: daysFromNow(-1), position: 0 }, // overdue on purpose
      { projectId: fakeNews.id, milestoneId: fnM2.id, title: "Compare BanglaBERT vs XLM-R", status: "todo", priority: "medium", assigneeId: sadia.id, createdById: nusrat.id, dueDate: daysFromNow(35), position: 1 },
      // Botnet survey
      { projectId: botnet.id, title: "List candidate datasets", status: "todo", priority: "low", assigneeId: tanvir.id, createdById: kamal.id, dueDate: daysFromNow(20), position: 0 },
    ])
    .returning();

  const reviewTask = insertedTasks[1]; // "Preprocess CIC-IoT-2023 dataset"

  // ---------- VENUES ----------
  console.log("🏛️  Creating venues...");
  const [ieeeAccess, compSec, eswa, iccit] = await db
    .insert(s.venues)
    .values([
      { name: "IEEE Access", type: "journal", publisher: "IEEE", quartile: "Q1", url: "https://ieeeaccess.ieee.org" },
      { name: "Computers & Security", type: "journal", publisher: "Elsevier", quartile: "Q1" },
      { name: "Expert Systems with Applications", type: "journal", publisher: "Elsevier", quartile: "Q1" },
      { name: "International Conference on Computer and Information Technology (ICCIT)", type: "conference", publisher: "IEEE", deadline: daysFromNow(25) },
      { name: "IEEE International Conference on Communications (ICC)", type: "conference", publisher: "IEEE", deadline: daysFromNow(60) },
    ])
    .returning();

  // ---------- SUBMISSIONS ----------
  console.log("📄 Creating submissions...");
  const [sub1, sub2, sub3, sub4] = await db
    .insert(s.submissions)
    .values([
      {
        groupId: netsec.id,
        projectId: ids.id,
        venueId: compSec.id,
        title: "FedIoT-IDS: Federated Intrusion Detection for Smart Homes",
        abstract: "We propose a federated learning approach to IoT intrusion detection that keeps device data local.",
        status: "internal_review", // waiting for supervisor approval
        researchArea: "Network security",
        correspondingAuthorId: arif.id,
      },
      {
        groupId: ai.id,
        projectId: fakeNews.id,
        venueId: iccit.id,
        title: "A Benchmark Dataset for Bangla Fake News Detection",
        abstract: "We release a manually annotated dataset of Bangla news articles.",
        status: "drafting",
        researchArea: "Natural language processing",
        correspondingAuthorId: sadia.id,
      },
      {
        groupId: netsec.id,
        venueId: ieeeAccess.id,
        title: "Lightweight Anomaly Detection for Low-Power IoT Gateways",
        status: "revision",
        correspondingAuthorId: tanvir.id,
        approvedById: kamal.id,
        approvedAt: daysFromNow(-90),
        submittedAt: daysFromNow(-85),
      },
      {
        groupId: ai.id,
        venueId: eswa.id,
        title: "Sentiment Analysis of Bangla Product Reviews using Transformers",
        status: "published",
        correspondingAuthorId: mim.id,
        approvedById: nusrat.id,
        approvedAt: daysFromNow(-300),
        submittedAt: daysFromNow(-290),
        doi: "10.0000/demo.2026.001",
      },
    ])
    .returning();

  await db.insert(s.submissionAuthors).values([
    { submissionId: sub1.id, userId: arif.id, authorOrder: 1 },
    { submissionId: sub1.id, userId: tanvir.id, authorOrder: 2 },
    { submissionId: sub1.id, userId: kamal.id, authorOrder: 3 },
    { submissionId: sub2.id, userId: sadia.id, authorOrder: 1 },
    { submissionId: sub2.id, userId: mim.id, authorOrder: 2 },
    { submissionId: sub2.id, userId: nusrat.id, authorOrder: 3 },
    { submissionId: sub3.id, userId: tanvir.id, authorOrder: 1 },
    { submissionId: sub3.id, userId: kamal.id, authorOrder: 2 },
    { submissionId: sub4.id, userId: mim.id, authorOrder: 1 },
    { submissionId: sub4.id, userId: nusrat.id, authorOrder: 2 },
  ]);

  // Placeholder PDFs, so the demo download links work. filePath is the
  // file's key inside the uploads folder (see src/lib/storage.ts).
  // Old uploads are removed too: their submissions were just deleted above.
  await removeFolder("submissions");
  await removeFolder("tasks"); // task attachments
  await removeFolder("demo");
  const demoVersions = [
    { submissionId: sub1.id, version: 1, fileName: "fediot-ids-v1.pdf", note: "First full draft", uploadedById: arif.id, title: "FedIoT-IDS (draft v1)" },
    { submissionId: sub3.id, version: 1, fileName: "lightweight-ad-v1.pdf", note: "Submitted version", uploadedById: tanvir.id, title: "Lightweight Anomaly Detection (v1)" },
    { submissionId: sub3.id, version: 2, fileName: "lightweight-ad-v2.pdf", note: "Revision addressing reviewer 2", uploadedById: tanvir.id, title: "Lightweight Anomaly Detection (v2)" },
  ];
  for (const v of demoVersions) await saveFile(`demo/${v.fileName}`, makePdf(v.title));
  await db.insert(s.manuscriptVersions).values(
    demoVersions.map((v) => ({
      submissionId: v.submissionId,
      version: v.version,
      fileName: v.fileName,
      note: v.note,
      uploadedById: v.uploadedById,
      filePath: `demo/${v.fileName}`,
    })),
  );

  await db.insert(s.reviewDecisions).values([
    {
      submissionId: sub3.id,
      round: 1,
      decision: "major_revision",
      reviewerComments: "Reviewer 1: Compare against more recent baselines.\nReviewer 2: Clarify energy measurements.",
      receivedAt: daysFromNow(-20),
      latestVersion: 1, // v2 came after this decision, so Tanvir can resubmit
    },
  ]);

  // ---------- CHECKLIST + REFERENCE LIBRARY ----------
  console.log("📚 Creating a checklist and reference libraries...");
  await db.insert(s.taskChecklistItems).values([
    { taskId: reviewTask.id, text: "Remove duplicate flows", done: true, position: 0, createdById: arif.id },
    { taskId: reviewTask.id, text: "Normalise features", done: true, position: 1, createdById: arif.id },
    { taskId: reviewTask.id, text: "Report class distribution", done: false, position: 2, createdById: kamal.id },
  ]);
  const [refFl, , refBert] = await db
    .insert(s.libraryReferences)
    .values([
      { groupId: netsec.id, citationKey: "mcmahan2017communication", entryType: "inproceedings", title: "Communication-Efficient Learning of Deep Networks from Decentralized Data", authors: "McMahan, Brendan and Moore, Eider and Ramage, Daniel and Hampson, Seth and Arcas, Blaise Aguera y", year: 2017, venue: "Proceedings of AISTATS", pages: "1273-1282", addedById: kamal.id },
      { groupId: netsec.id, citationKey: "neto2023ciciot", entryType: "article", title: "CICIoT2023: A Real-Time Dataset and Benchmark for Large-Scale Attacks in IoT Environment", authors: "Neto, Euclides Carlos Pinto and Dadkhah, Sajjad and Ferreira, Raphael and others", year: 2023, venue: "Sensors", volume: "23", addedById: arif.id },
      { groupId: ai.id, citationKey: "bhattacharjee2022banglabert", entryType: "inproceedings", title: "BanglaBERT: Language Model Pretraining and Benchmarks for Low-Resource Language Understanding Evaluation in Bangla", authors: "Bhattacharjee, Abhik and Hasan, Tahmid and others", year: 2022, venue: "Findings of NAACL", addedById: nusrat.id },
    ])
    .returning();
  await db.insert(s.projectReferences).values([
    { projectId: ids.id, referenceId: refFl.id },
    { projectId: fakeNews.id, referenceId: refBert.id },
  ]);
  await db.insert(s.submissionReferences).values({ submissionId: sub1.id, referenceId: refFl.id });

  // ---------- COMMENTS, NOTIFICATIONS, ACTIVITY ----------
  console.log("💬 Creating comments, notifications and activity...");
  await db.insert(s.comments).values([
    { authorId: arif.id, taskId: reviewTask.id, body: "Preprocessing done. Removed duplicate flows and normalised features. Please review the notebook." },
    { authorId: kamal.id, submissionId: sub1.id, body: "Strengthen the related work section before I approve." },
  ]);
  // A formatted comment with an @mention (stored as @[Name] + a comment_mentions row)
  const [mentionComment] = await db
    .insert(s.comments)
    .values({
      authorId: kamal.id,
      taskId: reviewTask.id,
      body: "Looks **good**, @[Arif Hasan]. Before you move on:\n- report the class distribution *before and after* balancing\n- keep the `seed=42` setting",
    })
    .returning();
  await db.insert(s.commentMentions).values({ commentId: mentionComment.id, userId: arif.id });

  await db.insert(s.notifications).values([
    { userId: kamal.id, message: "Arif Hasan moved \"Preprocess CIC-IoT-2023 dataset\" to In review", link: `/tasks/${reviewTask.id}` },
    { userId: kamal.id, message: "\"FedIoT-IDS\" is waiting for your approval", link: `/submissions/${sub1.id}` },
    { userId: arif.id, message: "Dr. Kamal Hossain commented on your submission", link: `/submissions/${sub1.id}`, read: true },
    { userId: mim.id, message: "Task \"Label 1,000 articles\" is overdue", link: "/tasks" },
  ]);

  await db.insert(s.activityLogs).values([
    // groupId / projectId let each group and project page show its own feed.
    // createdAt is spread out in the past so the feeds read in a sensible order.
    { actorId: admin.id, action: "created group Network Security Lab", entityType: "group", entityId: netsec.id, groupId: netsec.id, createdAt: daysFromNow(-70) },
    { actorId: admin.id, action: "created group Applied AI Lab", entityType: "group", entityId: ai.id, groupId: ai.id, createdAt: daysFromNow(-69) },
    { actorId: kamal.id, action: "created project IoT Intrusion Detection with Federated Learning", entityType: "project", entityId: ids.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-60) },
    { actorId: nusrat.id, action: "created project Bangla Fake News Detection with LLMs", entityType: "project", entityId: fakeNews.id, groupId: ai.id, projectId: fakeNews.id, createdAt: daysFromNow(-30) },
    { actorId: kamal.id, action: "completed milestone \"Literature review\"", entityType: "project", entityId: ids.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-20) },
    { actorId: arif.id, action: "moved task \"Preprocess CIC-IoT-2023 dataset\" to In review", entityType: "task", entityId: reviewTask.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-1) },
    { actorId: arif.id, action: "sent submission for internal review", entityType: "submission", entityId: sub1.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-1) },
  ]);

  console.log("\n✅ Done! Sample logins (password for all: password123):");
  console.log("   admin@lab.test       → Admin (two-step login: add the key");
  console.log(`                          ${DEMO_ADMIN_TOTP_SECRET} to an authenticator app,`);
  console.log("                          or run `npm run demo:code` for the current code)");
  console.log("   kamal@lab.test       → Supervisor (Network Security Lab)");
  console.log("   nusrat@lab.test      → Supervisor (Applied AI Lab)");
  console.log("   arif@lab.test        → Researcher");
  console.log("   sadia@lab.test, tanvir@lab.test, mim@lab.test → Researchers");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Seeding failed:", err);
    process.exit(1);
  });
