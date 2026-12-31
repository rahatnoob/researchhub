// =============================================================
// SEED CORE — reusable, transactional local database seeder.
// Shared by the `src/db/seed.ts` CLI and the Playwright E2E
// `resetDb()` helper (called in-process with cached bcrypt hash
// and a single SQLite transaction per reset).
// =============================================================

import { existsSync } from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import * as s from "./schema";
import { removeFolder, saveFile } from "../lib/storage";
import { DEMO_ADMIN_TOTP_SECRET } from "../lib/demo";
import { templateFieldRows } from "../lib/extraction-templates";
import { prismaChecklistRows } from "../lib/prisma";
import { defaultQualityCriteriaRows, submissionPackageChecklistRows } from "../lib/review-synthesis";
import { FULL_REVIEW_FEATURES, initialChecklistRows } from "../lib/review-templates";
import { DEFAULT_ROLE_PRESETS } from "../lib/permissions";
import { encryptTotpSecret } from "../lib/totp";

export type SeedOptions = {
  databaseUrl?: string;
  uploadsDir?: string;
  totpEncryptionKey?: string;
  silent?: boolean;
};

type CachedClient = {
  client: Client;
  db: ReturnType<typeof drizzle<typeof s>>;
};

const clientCache = new Map<string, CachedClient>();
let passwordHashPromise: Promise<string> | null = null;

function getSeedDb(databaseUrl: string) {
  let cached = clientCache.get(databaseUrl);
  if (!cached) {
    const client = createClient({ url: databaseUrl, timeout: 5000 });
    const db = drizzle({ client, schema: s });
    cached = { client, db };
    clientCache.set(databaseUrl, cached);
  }
  return cached.db;
}

export function closeSeedClients() {
  for (const { client } of clientCache.values()) {
    client.close();
  }
  clientCache.clear();
}

function getDemoPasswordHash() {
  if (!passwordHashPromise) {
    passwordHashPromise = bcrypt.hash("password123", 10);
  }
  return passwordHashPromise;
}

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

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (n: number) => new Date(Date.now() + n * DAY);

const DEMO_FILES = [
  { fileName: "fediot-ids-v1.pdf", note: "First full draft", title: "FedIoT-IDS (draft v1)" },
  { fileName: "lightweight-ad-v1.pdf", note: "Submitted version", title: "Lightweight Anomaly Detection (v1)" },
  { fileName: "lightweight-ad-v2.pdf", note: "Revision addressing reviewer 2", title: "Lightweight Anomaly Detection (v2)" },
  { fileName: "bio-alphafold-v1.pdf", note: "BioAI Lab draft", title: "AlphaFold Variant Analysis (v1)" },
] as const;

export async function seedDatabase(options: SeedOptions = {}) {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL ?? "file:local.db";
  const silent = options.silent ?? false;
  const log = (...args: unknown[]) => {
    if (!silent) console.log(...args);
  };

  // SAFETY CHECK: the seed DELETES everything first. It must never run against
  // the live (Turso) database, so it refuses any DATABASE_URL that isn't a
  // local "file:" database.
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("Refusing to seed: DATABASE_URL is not a local file: database.");
  }

  delete process.env.BLOB_READ_WRITE_TOKEN;
  if (options.uploadsDir) {
    process.env.UPLOADS_DIR = options.uploadsDir;
  }
  if (options.totpEncryptionKey) {
    process.env.TOTP_ENCRYPTION_KEY = options.totpEncryptionKey;
  }

  const db = getSeedDb(databaseUrl);
  const passwordHash = await getDemoPasswordHash();
  const adminTwoStep = { totpSecret: encryptTotpSecret(DEMO_ADMIN_TOTP_SECRET), totpEnabledAt: new Date() };
  const uploadsRoot = path.resolve(process.cwd(), process.env.UPLOADS_DIR ?? "uploads");

  // Perform filesystem cleanup/creation outside the DB transaction.
  await Promise.all([removeFolder("tenants"), removeFolder("submissions"), removeFolder("tasks")]);
  await Promise.all(
    DEMO_FILES.map(async (f) => {
      const target = path.join(uploadsRoot, "demo", f.fileName);
      if (!existsSync(target)) {
        await saveFile(`demo/${f.fileName}`, makePdf(f.title));
      }
    }),
  );

  log("🧹 Clearing old data...");
  await db.transaction(async (tx) => {
    const keptSessions = (await tx.select().from(s.sessions)).filter((row) => row.userId.startsWith("user-"));
    await tx.delete(s.emailOutbox);
    await tx.delete(s.emailTokens);
    await tx.delete(s.recoveryCodes);
    await tx.delete(s.sessions);
    await tx.delete(s.securityEvents);
    await tx.delete(s.loginAttempts);
    await tx.delete(s.rateLimits);
    await tx.delete(s.activityLogs);
    await tx.delete(s.notifications);
    await tx.delete(s.commentMentions);
    await tx.delete(s.comments);
    await tx.delete(s.submissionReferences);
    await tx.delete(s.projectReferences);
    await tx.delete(s.reviewProtocolImports);
    await tx.delete(s.reviewDirectionExistingReviews);
    await tx.delete(s.reviewDirectionStudies);
    await tx.delete(s.reviewDirections);
    await tx.delete(s.reviewTargetVenues);
    await tx.delete(s.reviewStudyTaxonomy);
    await tx.delete(s.reviewTaxonomyNodes);
    await tx.delete(s.reviewQualityAssessments);
    await tx.delete(s.reviewQualityCriteria);
    await tx.delete(s.reviewGapLinks);
    await tx.delete(s.reviewGaps);
    await tx.delete(s.reviewExistingReviews);
    await tx.delete(s.reviewExtractionValues);
    await tx.delete(s.reviewExtractionFields);
    await tx.delete(s.reviewScreeningVotes);
    await tx.delete(s.reviewStudies);
    await tx.delete(s.reviewSearches);
    await tx.delete(s.reviewChecklists);
    await tx.delete(s.reviewProtocolChanges);
    await tx.delete(s.reviewCriteria);
    await tx.delete(s.reviewObjectives);
    await tx.delete(s.reviewQuestions);
    await tx.delete(s.literatureReviews);
    await tx.delete(s.libraryReferences);
    await tx.delete(s.taskAttachments);
    await tx.delete(s.taskChecklistItems);
    await tx.delete(s.pushOutbox);
    await tx.delete(s.pushSubscriptions);
    await tx.delete(s.reviewDecisions);
    await tx.delete(s.manuscriptVersions);
    await tx.delete(s.submissionAuthors);
    await tx.delete(s.submissions);
    await tx.delete(s.venues);
    await tx.delete(s.tasks);
    await tx.delete(s.milestones);
    await tx.delete(s.projectMembers);
    await tx.delete(s.projects);
    await tx.delete(s.groupPermissionOverrides);
    await tx.delete(s.groupInvites);
    await tx.delete(s.groupMembers);
    await tx.delete(s.researchGroups);
    await tx.delete(s.tenantInvites);
    await tx.delete(s.tenantMemberRoles);
    await tx.delete(s.tenantRoles);
    await tx.delete(s.tenantMemberships);
    await tx.delete(s.platformSettings);
    await tx.delete(s.tenants);
    await tx.delete(s.users);

    // ---------- USERS ----------
    log("👤 Creating users...");
    const dept = "Department of Computer Science and Engineering";
    const bioDept = "Department of Computational Biology";
    const emailVerifiedAt = new Date();

    const [admin, kamal, nusrat, arif, sadia, tanvir, mim, bioAdmin, bioSup, bioRes, dual] = await tx
      .insert(s.users)
      .values([
        { id: "user-admin", name: "Lab Admin", email: "admin@lab.test", isSuperAdmin: true, designation: "Research Office", department: dept, passwordHash, emailVerifiedAt, ...adminTwoStep },
        { id: "user-kamal", name: "Dr. Kamal Hossain", email: "kamal@lab.test", designation: "Associate Professor", department: dept, passwordHash, emailVerifiedAt },
        { id: "user-nusrat", name: "Dr. Nusrat Jahan", email: "nusrat@lab.test", designation: "Assistant Professor", department: dept, passwordHash, emailVerifiedAt },
        { id: "user-arif", name: "Arif Hasan", email: "arif@lab.test", designation: "MSc Student", department: dept, passwordHash, emailVerifiedAt },
        { id: "user-sadia", name: "Sadia Islam", email: "sadia@lab.test", designation: "BSc Thesis Student", department: dept, passwordHash, emailVerifiedAt },
        { id: "user-tanvir", name: "Tanvir Ahmed", email: "tanvir@lab.test", designation: "Research Assistant", department: dept, passwordHash, emailVerifiedAt },
        { id: "user-mim", name: "Mim Akter", email: "mim@lab.test", designation: "BSc Thesis Student", department: dept, passwordHash, emailVerifiedAt },
        // Second tenant (bio-lab) users
        { id: "user-bio-admin", name: "Bio Admin", email: "bio-admin@bio.test", isSuperAdmin: false, designation: "Lab Director", department: bioDept, passwordHash, emailVerifiedAt, ...adminTwoStep },
        { id: "user-bio-sup", name: "Dr. Tariq Rahman", email: "bio-sup@bio.test", designation: "Principal Investigator", department: bioDept, passwordHash, emailVerifiedAt },
        { id: "user-bio-res", name: "Nadia Chowdhury", email: "bio-res@bio.test", designation: "PhD Fellow", department: bioDept, passwordHash, emailVerifiedAt },
        // Dual-workspace user: researcher in default, supervisor in bio-lab
        { id: "user-dual", name: "Farhan Karim", email: "dual@lab.test", designation: "Visiting Fellow", department: "Cross-Lab", passwordHash, emailVerifiedAt },
      ])
      .returning();
    if (keptSessions.length) await tx.insert(s.sessions).values(keptSessions);

    // ---------- TENANTS & MEMBERSHIPS ----------
    const tenantId = "tenant-default";
    const bioTenantId = "tenant-bio-lab";
    await tx.insert(s.tenants).values([
      {
        id: tenantId,
        slug: "default",
        name: "ResearchHub",
        description: "Department of Computer Science & Engineering",
        status: "active",
        accentColor: "indigo",
        registrationMode: "open",
        allowedDomains: [],
        venueTypes: ["journal", "conference"],
        researchAreas: ["Network security", "Machine learning", "Natural language processing"],
        deadlineWarningDays: 30,
        weekStartsOn: 6,
        timezone: "Asia/Dhaka",
        createdById: admin.id,
      },
      {
        id: bioTenantId,
        slug: "bio-lab",
        name: "BioAI Lab",
        description: "Computational Biology & Bioinformatics",
        status: "active",
        accentColor: "emerald",
        registrationMode: "domains",
        allowedDomains: ["bio.test"],
        venueTypes: ["journal", "conference", "preprint"],
        researchAreas: ["Bioinformatics", "Medical imaging"],
        deadlineWarningDays: 21,
        weekStartsOn: 1,
        timezone: "UTC",
        createdById: bioAdmin.id,
      },
    ]);

    await tx.insert(s.platformSettings).values({
      id: 1,
      multiTenantEnabled: true,
      allowSelfServeWorkspaces: true,
      primaryTenantId: tenantId,
    });

    await tx.insert(s.tenantMemberships).values([
      // default tenant (original 7 users + dual as researcher)
      { tenantId, userId: admin.id, role: "admin", designation: admin.designation, department: dept },
      { tenantId, userId: kamal.id, role: "supervisor", designation: kamal.designation, department: dept },
      { tenantId, userId: nusrat.id, role: "supervisor", designation: nusrat.designation, department: dept },
      { tenantId, userId: arif.id, role: "researcher", designation: arif.designation, department: dept },
      { tenantId, userId: sadia.id, role: "researcher", designation: sadia.designation, department: dept },
      { tenantId, userId: tanvir.id, role: "researcher", designation: tanvir.designation, department: dept },
      { tenantId, userId: mim.id, role: "researcher", designation: mim.designation, department: dept },
      { tenantId, userId: dual.id, role: "researcher", designation: dual.designation, department: "Cross-Lab" },
      // bio-lab tenant (admin@lab.test is deliberately NOT a member — privacy-first super-admin!)
      { tenantId: bioTenantId, userId: bioAdmin.id, role: "admin", designation: bioAdmin.designation, department: bioDept },
      { tenantId: bioTenantId, userId: bioSup.id, role: "supervisor", designation: bioSup.designation, department: bioDept },
      { tenantId: bioTenantId, userId: bioRes.id, role: "researcher", designation: bioRes.designation, department: bioDept },
      { tenantId: bioTenantId, userId: dual.id, role: "supervisor", designation: dual.designation, department: "Cross-Lab" },
    ]);

    // ---------- DISCORD-STYLE WORKSPACE ROLES ----------
    await tx.insert(s.tenantRoles).values(
      [tenantId, bioTenantId].flatMap((tid) =>
        DEFAULT_ROLE_PRESETS.map((preset) => ({
          id: `role-${tid}-${preset.systemKey}`,
          tenantId: tid,
          name: preset.name,
          description: preset.description,
          color: preset.color,
          position: preset.position,
          permissions: [...preset.permissions],
          isDefault: preset.isDefault,
          systemKey: preset.systemKey,
        })),
      ),
    );
    await tx.insert(s.tenantMemberRoles).values([
      { tenantId, userId: admin.id, roleId: `role-${tenantId}-admin` },
      { tenantId, userId: kamal.id, roleId: `role-${tenantId}-supervisor` },
      { tenantId, userId: nusrat.id, roleId: `role-${tenantId}-supervisor` },
      { tenantId: bioTenantId, userId: bioAdmin.id, roleId: `role-${bioTenantId}-admin` },
      { tenantId: bioTenantId, userId: bioSup.id, roleId: `role-${bioTenantId}-supervisor` },
      { tenantId: bioTenantId, userId: dual.id, roleId: `role-${bioTenantId}-supervisor` },
    ]);

    // ---------- GROUPS ----------
    log("👥 Creating research groups...");
    const [netsec, ai, robotics, genomics] = await tx
      .insert(s.researchGroups)
      .values([
        { tenantId, name: "Network Security Lab", description: "Intrusion detection, IoT security and secure networking.", supervisorId: kamal.id },
        { tenantId, name: "Applied AI Lab", description: "NLP and machine learning for Bangla language and social good.", supervisorId: nusrat.id },
        { tenantId, name: "Robotics & Embedded Systems", description: "Autonomous UAV navigation, visual-inertial odometry and embedded sensing.", supervisorId: kamal.id },
        { tenantId: bioTenantId, name: "Genomics Group", description: "Protein structure prediction and variant analysis.", supervisorId: bioSup.id },
      ])
      .returning();

    await tx.insert(s.groupMembers).values([
      { groupId: netsec.id, userId: kamal.id, role: "lead" },
      { groupId: netsec.id, userId: arif.id },
      { groupId: netsec.id, userId: tanvir.id },
      { groupId: ai.id, userId: nusrat.id, role: "lead" },
      { groupId: ai.id, userId: sadia.id },
      { groupId: ai.id, userId: mim.id },
      { groupId: ai.id, userId: tanvir.id },
      { groupId: robotics.id, userId: kamal.id, role: "lead" },
      { groupId: robotics.id, userId: arif.id },
      // bio-lab
      { groupId: genomics.id, userId: bioSup.id, role: "lead" },
      { groupId: genomics.id, userId: bioRes.id },
      { groupId: genomics.id, userId: dual.id },
    ]);

    await tx.insert(s.groupInvites).values([
      { tenantId, groupId: netsec.id, email: "newstudent@lab.test", invitedById: kamal.id },
      { tenantId, groupId: netsec.id, email: "sadia@lab.test", invitedById: kamal.id },
    ]);

    // ---------- PROJECTS ----------
    log("📁 Creating projects, milestones and tasks...");
    const [ids, fakeNews, botnet, folding] = await tx
      .insert(s.projects)
      .values([
        {
          tenantId,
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
          tenantId,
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
          tenantId,
          groupId: netsec.id,
          title: "Botnet Traffic Dataset Survey",
          description: "Survey of public botnet datasets and their limitations.",
          status: "planning",
          createdById: kamal.id,
        },
        {
          tenantId: bioTenantId,
          groupId: genomics.id,
          title: "Protein Folding Benchmark",
          description: "Evaluating structural confidence metrics across protein families.",
          status: "active",
          researchArea: "Bioinformatics",
          startDate: daysFromNow(-20),
          endDate: daysFromNow(90),
          createdById: bioSup.id,
        },
      ])
      .returning();

    await tx.insert(s.projectMembers).values([
      { projectId: ids.id, userId: kamal.id },
      { projectId: ids.id, userId: arif.id },
      { projectId: ids.id, userId: tanvir.id },
      { projectId: fakeNews.id, userId: nusrat.id },
      { projectId: fakeNews.id, userId: sadia.id },
      { projectId: fakeNews.id, userId: mim.id },
      { projectId: botnet.id, userId: kamal.id },
      { projectId: botnet.id, userId: tanvir.id },
      // bio-lab
      { projectId: folding.id, userId: bioSup.id },
      { projectId: folding.id, userId: bioRes.id },
      { projectId: folding.id, userId: dual.id },
    ]);

    const [idsM1, idsM2, , fnM1, fnM2, foldM1] = await tx
      .insert(s.milestones)
      .values([
        { projectId: ids.id, title: "Literature review", dueDate: daysFromNow(-20), completed: true },
        { projectId: ids.id, title: "Baseline experiments", dueDate: daysFromNow(10) },
        { projectId: ids.id, title: "Paper draft", dueDate: daysFromNow(45) },
        { projectId: fakeNews.id, title: "Dataset collection", dueDate: daysFromNow(5) },
        { projectId: fakeNews.id, title: "Model fine-tuning", dueDate: daysFromNow(40) },
        { projectId: folding.id, title: "Model evaluation", dueDate: daysFromNow(14) },
      ])
      .returning();

    const insertedTasks = await tx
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
        { projectId: fakeNews.id, milestoneId: fnM1.id, title: "Label 1,000 articles", status: "todo", priority: "high", assigneeId: mim.id, createdById: nusrat.id, dueDate: daysFromNow(-1), position: 0 },
        { projectId: fakeNews.id, milestoneId: fnM2.id, title: "Compare BanglaBERT vs XLM-R", status: "todo", priority: "medium", assigneeId: sadia.id, createdById: nusrat.id, dueDate: daysFromNow(35), position: 1 },
        // Botnet survey
        { projectId: botnet.id, title: "List candidate datasets", status: "todo", priority: "low", assigneeId: tanvir.id, createdById: kamal.id, dueDate: daysFromNow(20), position: 0 },
        // bio-lab tasks
        { projectId: folding.id, milestoneId: foldM1.id, title: "Run pLDDT calibration scripts", status: "in_progress", priority: "high", assigneeId: bioRes.id, createdById: bioSup.id, dueDate: daysFromNow(7), position: 0 },
        { projectId: folding.id, milestoneId: foldM1.id, title: "Audit protein variant test set", status: "todo", priority: "medium", assigneeId: dual.id, createdById: bioSup.id, dueDate: daysFromNow(12), position: 0 },
      ])
      .returning();

    const reviewTask = insertedTasks[1];

    // ---------- VENUES ----------
    log("🏛️  Creating venues...");
    const [ieeeAccess, compSec, eswa, iccit, , natureMethods] = await tx
      .insert(s.venues)
      .values([
        {
          tenantId,
          name: "IEEE Access",
          type: "journal",
          publisher: "IEEE",
          quartile: "Q1",
          url: "https://ieeeaccess.ieee.org",
          acceptsSystematicReviews: "yes",
          indexingNote: "SCIE, Scopus",
          openAccessFeeNote: "Gold Open Access (APC applies)",
          methodExpectations: "PRISMA 2020 + quality appraisal expected",
        },
        { tenantId, name: "Computers & Security", type: "journal", publisher: "Elsevier", quartile: "Q1" },
        { tenantId, name: "Expert Systems with Applications", type: "journal", publisher: "Elsevier", quartile: "Q1" },
        { tenantId, name: "International Conference on Computer and Information Technology (ICCIT)", type: "conference", publisher: "IEEE", deadline: daysFromNow(25) },
        { tenantId, name: "IEEE International Conference on Communications (ICC)", type: "conference", publisher: "IEEE", deadline: daysFromNow(60) },
        { tenantId: bioTenantId, name: "Nature Methods", type: "journal", publisher: "Springer Nature", quartile: "Q1", deadline: daysFromNow(20) },
      ])
      .returning();

    // ---------- SUBMISSIONS ----------
    log("📄 Creating submissions...");
    const [sub1, sub2, sub3, sub4, bioSub1] = await tx
      .insert(s.submissions)
      .values([
        {
          tenantId,
          groupId: netsec.id,
          projectId: ids.id,
          venueId: compSec.id,
          title: "FedIoT-IDS: Federated Intrusion Detection for Smart Homes",
          abstract: "We propose a federated learning approach to IoT intrusion detection that keeps device data local.",
          status: "internal_review",
          researchArea: "Network security",
          correspondingAuthorId: arif.id,
        },
        {
          tenantId,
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
          tenantId,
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
          tenantId,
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
        {
          tenantId: bioTenantId,
          groupId: genomics.id,
          projectId: folding.id,
          venueId: natureMethods.id,
          title: "AlphaFold Variant Analysis",
          abstract: "Benchmarking structural mutation effects on curated protein benchmarks.",
          status: "drafting",
          researchArea: "Bioinformatics",
          correspondingAuthorId: bioRes.id,
        },
      ])
      .returning();

    await tx.insert(s.submissionAuthors).values([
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
      // bio-lab
      { submissionId: bioSub1.id, userId: bioRes.id, authorOrder: 1 },
      { submissionId: bioSub1.id, userId: bioSup.id, authorOrder: 2 },
    ]);

    const demoVersions = [
      { submissionId: sub1.id, version: 1, fileName: DEMO_FILES[0].fileName, note: DEMO_FILES[0].note, uploadedById: arif.id },
      { submissionId: sub3.id, version: 1, fileName: DEMO_FILES[1].fileName, note: DEMO_FILES[1].note, uploadedById: tanvir.id },
      { submissionId: sub3.id, version: 2, fileName: DEMO_FILES[2].fileName, note: DEMO_FILES[2].note, uploadedById: tanvir.id },
      { submissionId: bioSub1.id, version: 1, fileName: DEMO_FILES[3].fileName, note: DEMO_FILES[3].note, uploadedById: bioRes.id },
    ];
    await tx.insert(s.manuscriptVersions).values(
      demoVersions.map((v) => ({
        submissionId: v.submissionId,
        version: v.version,
        fileName: v.fileName,
        note: v.note,
        uploadedById: v.uploadedById,
        filePath: `demo/${v.fileName}`,
      })),
    );

    await tx.insert(s.reviewDecisions).values([
      {
        submissionId: sub3.id,
        round: 1,
        decision: "major_revision",
        reviewerComments: "Reviewer 1: Compare against more recent baselines.\nReviewer 2: Clarify energy measurements.",
        receivedAt: daysFromNow(-20),
        latestVersion: 1,
      },
    ]);

    // ---------- CHECKLIST + REFERENCE LIBRARY ----------
    log("📚 Creating a checklist and reference libraries...");
    await tx.insert(s.taskChecklistItems).values([
      { taskId: reviewTask.id, text: "Remove duplicate flows", done: true, position: 0, createdById: arif.id },
      { taskId: reviewTask.id, text: "Normalise features", done: true, position: 1, createdById: arif.id },
      { taskId: reviewTask.id, text: "Report class distribution", done: false, position: 2, createdById: kamal.id },
    ]);
    const [refFl, , refBert, refBioFold] = await tx
      .insert(s.libraryReferences)
      .values([
        { tenantId, groupId: netsec.id, citationKey: "mcmahan2017communication", entryType: "inproceedings", title: "Communication-Efficient Learning of Deep Networks from Decentralized Data", authors: "McMahan, Brendan and Moore, Eider and Ramage, Daniel and Hampson, Seth and Arcas, Blaise Aguera y", year: 2017, venue: "Proceedings of AISTATS", pages: "1273-1282", addedById: kamal.id },
        { tenantId, groupId: netsec.id, citationKey: "neto2023ciciot", entryType: "article", title: "CICIoT2023: A Real-Time Dataset and Benchmark for Large-Scale Attacks in IoT Environment", authors: "Neto, Euclides Carlos Pinto and Dadkhah, Sajjad and Ferreira, Raphael and others", year: 2023, venue: "Sensors", volume: "23", addedById: arif.id },
        { tenantId, groupId: ai.id, citationKey: "bhattacharjee2022banglabert", entryType: "inproceedings", title: "BanglaBERT: Language Model Pretraining and Benchmarks for Low-Resource Language Understanding Evaluation in Bangla", authors: "Bhattacharjee, Abhik and Hasan, Tahmid and others", year: 2022, venue: "Findings of NAACL", addedById: nusrat.id },
        { tenantId: bioTenantId, groupId: genomics.id, citationKey: "jumper2021alphafold", entryType: "article", title: "Highly accurate protein structure prediction with AlphaFold", authors: "Jumper, John and Evans, Richard and Pritzel, Alexander and others", year: 2021, venue: "Nature", pages: "583-589", addedById: bioSup.id },
      ])
      .returning();
    await tx.insert(s.projectReferences).values([
      { projectId: ids.id, referenceId: refFl.id },
      { projectId: fakeNews.id, referenceId: refBert.id },
    ]);
    await tx.insert(s.submissionReferences).values({ submissionId: sub1.id, referenceId: refFl.id });

    // ---------- COMMENTS, NOTIFICATIONS, ACTIVITY ----------
    log("💬 Creating comments, notifications and activity...");
    await tx.insert(s.comments).values([
      { authorId: arif.id, taskId: reviewTask.id, body: "Preprocessing done. Removed duplicate flows and normalised features. Please review the notebook." },
      { authorId: kamal.id, submissionId: sub1.id, body: "Strengthen the related work section before I approve." },
    ]);
    const [mentionComment] = await tx
      .insert(s.comments)
      .values({
        authorId: kamal.id,
        taskId: reviewTask.id,
        body: "Looks **good**, @[Arif Hasan]. Before you move on:\n- report the class distribution *before and after* balancing\n- keep the `seed=42` setting",
      })
      .returning();
    await tx.insert(s.commentMentions).values({ commentId: mentionComment.id, userId: arif.id });

    await tx.insert(s.notifications).values([
      { tenantId, userId: kamal.id, message: "Arif Hasan moved \"Preprocess CIC-IoT-2023 dataset\" to In review", link: `/t/default/tasks/${reviewTask.id}` },
      { tenantId, userId: kamal.id, message: "\"FedIoT-IDS\" is waiting for your approval", link: `/t/default/submissions/${sub1.id}` },
      { tenantId, userId: arif.id, message: "Dr. Kamal Hossain commented on your submission", link: `/t/default/submissions/${sub1.id}`, read: true },
      { tenantId, userId: mim.id, message: "Task \"Label 1,000 articles\" is overdue", link: "/t/default/tasks" },
      { tenantId: bioTenantId, userId: bioSup.id, message: "Nadia Chowdhury started \"AlphaFold Variant Analysis\"", link: `/t/bio-lab/submissions/${bioSub1.id}` },
    ]);

    await tx.insert(s.activityLogs).values([
      { tenantId, actorId: admin.id, action: "created group Network Security Lab", entityType: "group", entityId: netsec.id, groupId: netsec.id, createdAt: daysFromNow(-70) },
      { tenantId, actorId: admin.id, action: "created group Applied AI Lab", entityType: "group", entityId: ai.id, groupId: ai.id, createdAt: daysFromNow(-69) },
      { tenantId, actorId: kamal.id, action: "created project IoT Intrusion Detection with Federated Learning", entityType: "project", entityId: ids.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-60) },
      { tenantId, actorId: nusrat.id, action: "created project Bangla Fake News Detection with LLMs", entityType: "project", entityId: fakeNews.id, groupId: ai.id, projectId: fakeNews.id, createdAt: daysFromNow(-30) },
      { tenantId, actorId: kamal.id, action: "completed milestone \"Literature review\"", entityType: "project", entityId: ids.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-20) },
      { tenantId, actorId: arif.id, action: "moved task \"Preprocess CIC-IoT-2023 dataset\" to In review", entityType: "task", entityId: reviewTask.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-1) },
      { tenantId, actorId: arif.id, action: "sent submission for internal review", entityType: "submission", entityId: sub1.id, groupId: netsec.id, projectId: ids.id, createdAt: daysFromNow(-1) },
      { tenantId: bioTenantId, actorId: bioSup.id, action: "created project Protein Folding Benchmark", entityType: "project", entityId: folding.id, groupId: genomics.id, projectId: folding.id, createdAt: daysFromNow(-20) },
    ]);

    // ---------- SYSTEMATIC LITERATURE REVIEWS ----------
    log("🔎 Creating sample systematic literature reviews...");
    const [uavReview, bioReview] = await tx
      .insert(s.literatureReviews)
      .values([
        {
          id: "review-uav-vio",
          tenantId,
          groupId: robotics.id,
          title: "Visual-Inertial Odometry for Resource-Constrained UAV Navigation: A Systematic Review",
          topic: "Evaluating computationally efficient visual-inertial state-estimation methods for small aerial robots operating in GPS-denied environments.",
          titleStyle: "descriptive",
          phase: "protocol_draft",
          screeningMode: "dual_blind",
          researchArea: "Security",
          frameworkType: "picoc",
          frameworkData: {
            population: "Embedded multi-rotor UAVs and small aerial robots",
            intervention: "Visual-Inertial Odometry (VIO) approaches",
            comparison: "Alternative VIO methods or estimator baselines",
            outcome: "Localization error, drift, latency, memory, power",
            context: "Resource-constrained hardware, GPS-denied indoor/outdoor settings",
            studyDesign: "Simulation, hardware benchmark, real-world flight",
            timePeriod: "2018–2026",
          },
          topicEvaluation: {
            importance: "Safe autonomous flight without GPS requires reliable low-power state estimation.",
            feasibility: "Literature review focused on published evaluations fits our semester schedule.",
            grandmaTechnical: "Evaluating computationally efficient visual-inertial state-estimation methods for resource-constrained aerial platforms.",
            grandmaPlain: "How can a small drone work out where it is without GPS while using limited computing power?",
            newspaperNeed: "GPS-denied navigation supports indoor inspection and disaster response.",
            newspaperStakeholders: "Robotics engineers, rescue teams, infrastructure operators",
            citationSummary: "Studies report conflicting accuracy–latency trade-offs across datasets and embedded boards.",
            debateSignals: ["competing_methods", "inconsistent_evaluation", "missing_deployment"],
          },
          objective: "To systematically characterize and compare localization performance, computational requirements, and deployment evidence of VIO approaches for UAV navigation.",
          searchStrategyNotes: "Concept blocks combining UAV/aerial robots with visual-inertial odometry/SLAM terms and resource constraints; piloted in IEEE Xplore and Scopus.",
          plannedDatabases: "IEEE Xplore, Scopus, Web of Science, ACM Digital Library, plus backward/forward citation chasing.",
          extractionVerificationMode: "second_reviewer",
          extractionPlan: "Pilot 16 technical columns on 3 studies; one researcher extracts and a second verifies reported numbers and units against source tables.",
          qualityPlan: "Assess included studies against the 8-item engineering appraisal rubric (QA1–QA8) covering dataset clarity, hardware specs, and reproducibility.",
          synthesisPlan: "Group studies into a method taxonomy and synthesize accuracy, latency, and energy metrics via structured narrative synthesis and comparative tables.",
          protocolReadinessVersion: 2,
          intendedContribution: "Synthesizing accuracy, latency, energy, and real-UAV validation reporting consistency across VIO categories.",
          contributionTypes: ["taxonomy", "comparison", "deployment", "evaluation_audit"],
          extractionTemplate: "uav_vio",
          existingReviewDimensions: [
            "UAV-specific?",
            "Embedded hardware?",
            "Accuracy comparison?",
            "Energy analysis?",
          ],
          proposedCoverageNote: "2018–2026",
          proposedDimensionCells: {
            "UAV-specific?": "Yes",
            "Embedded hardware?": "Yes",
            "Accuracy comparison?": "Yes",
            "Energy analysis?": "Yes",
          },
          synthesisApproach: "narrative",
          synthesisRationale: "Included studies report heterogeneous hardware, datasets, and metrics; structured narrative synthesis is appropriate.",
          manuscriptDraft: {
            abstract: "This systematic literature review evaluates computational efficiency, localization accuracy, and real-UAV deployment evidence of visual-inertial odometry methods for GPS-denied aerial robots.",
            introduction: "Small autonomous UAVs operating in GPS-denied environments rely on lightweight visual-inertial state estimation.",
          },
          enabledFeatures: FULL_REVIEW_FEATURES,
          topicApprovedById: kamal.id,
          topicApprovedAt: daysFromNow(-5),
          createdById: arif.id,
        },
        {
          id: "review-bio-fold",
          tenantId: bioTenantId,
          groupId: genomics.id,
          title: "Deep Learning Benchmarks for Protein Structure Prediction: A Systematic Review",
          topic: "Cataloging evaluation protocols and out-of-distribution generalization benchmarks for neural protein folding models.",
          titleStyle: "descriptive",
          phase: "exploratory",
          screeningMode: "single",
          frameworkType: "pcc",
          frameworkData: {
            population: "Protein structure prediction models",
            concept: "Benchmark datasets and accuracy metrics (pLDDT, TM-score, GDT_TS)",
            context: "Peer-reviewed computational biology literature (2020–2026)",
          },
          createdById: bioRes.id,
        },
      ])
      .returning();

    const [uavRq1, uavRq2] = await tx
      .insert(s.reviewQuestions)
      .values([
        {
          reviewId: uavReview.id,
          code: "RQ1",
          question: "What VIO approaches are used for UAV autonomous navigation?",
          evidencePlan: "Extract method/algorithm category, sensor suite, and taxonomy node for each included study.",
          position: 0,
        },
        {
          reviewId: uavReview.id,
          code: "RQ2",
          question: "How are localization accuracy, robustness, and efficiency evaluated?",
          evidencePlan: "Extract datasets, hardware platforms, evaluation metrics, latency, memory, and robustness test conditions.",
          position: 1,
        },
        {
          reviewId: uavReview.id,
          code: "RQ3",
          question: "How are these approaches validated on real UAV platforms?",
          evidencePlan: "Extract deployment environment (simulation vs. real flight test) and onboard power/energy reporting.",
          position: 2,
        },
        { reviewId: bioReview.id, code: "RQ1", question: "Which benchmark datasets are most frequently used to evaluate folding models?", position: 0 },
        { reviewId: bioReview.id, code: "RQ2", question: "How consistently is inference compute cost reported across studies?", position: 1 },
      ])
      .returning();

    const [, , , uavEc1] = await tx
      .insert(s.reviewCriteria)
      .values([
        { reviewId: uavReview.id, kind: "inclusion", code: "IC1", description: "Addresses UAVs or small aerial robots using visual-inertial estimation.", position: 0 },
        { reviewId: uavReview.id, kind: "inclusion", code: "IC2", description: "Reports quantitative localization, robustness, or computational outcomes.", position: 1 },
        { reviewId: uavReview.id, kind: "inclusion", code: "IC3", description: "Peer-reviewed study published between 2018 and 2026.", position: 2 },
        { reviewId: uavReview.id, kind: "exclusion", code: "EC1", description: "Exclusively addresses non-aerial robots with no aerial applicability.", position: 0 },
        { reviewId: uavReview.id, kind: "exclusion", code: "EC2", description: "Editorials, blog posts, or non-peer-reviewed summaries.", position: 1 },
      ])
      .returning();

    const uavChecklist = initialChecklistRows(uavReview.id).map((row) =>
      row.kind === "preliminary" && row.position < 5
        ? { ...row, done: true, updatedById: arif.id, updatedAt: daysFromNow(-3) }
        : row,
    );
    await tx.insert(s.reviewChecklists).values([
      ...uavChecklist,
      ...prismaChecklistRows(uavReview.id),
      ...initialChecklistRows(bioReview.id),
      ...prismaChecklistRows(bioReview.id),
    ]);

    // Phase 2 seeded searches, VIO library refs, studies & a dual-blind vote
    const [uavSearchIeee, , bioSearch] = await tx
      .insert(s.reviewSearches)
      .values([
        {
          tenantId,
          reviewId: uavReview.id,
          phase: "formal",
          databaseName: "IEEE Xplore",
          queryString: '("UAV" OR "drone") AND ("visual-inertial odometry" OR "visual-inertial SLAM")',
          concepts: [
            { concept: "Population", synonyms: ["UAV", "drone"] },
            { concept: "Method", synonyms: ["visual-inertial odometry", "visual-inertial SLAM"] },
          ],
          filtersNote: "2018–2026, English, journals and conferences",
          searchedAt: daysFromNow(-4),
          recordsRetrieved: 120,
          duplicatesRemoved: 18,
          pilotCheckNote: "Retrieved VINS-Mono and ORB-SLAM3 baseline papers.",
          createdById: arif.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          phase: "formal",
          databaseName: "Scopus",
          queryString: 'TITLE-ABS-KEY(("UAV" OR "aerial robot") AND ("VIO" OR "visual-inertial"))',
          filtersNote: "2018–2026, Computer Science & Engineering",
          searchedAt: daysFromNow(-3),
          recordsRetrieved: 95,
          duplicatesRemoved: 24,
          createdById: arif.id,
        },
        {
          tenantId: bioTenantId,
          reviewId: bioReview.id,
          phase: "formal",
          databaseName: "PubMed",
          queryString: '("protein structure prediction") AND ("benchmark" OR "AlphaFold")',
          searchedAt: daysFromNow(-2),
          recordsRetrieved: 40,
          duplicatesRemoved: 5,
          createdById: bioRes.id,
        },
      ])
      .returning();

    const [refVins, refOrb, refOkvis, refBench] = await tx
      .insert(s.libraryReferences)
      .values([
        {
          tenantId,
          groupId: robotics.id,
          citationKey: "qin2018vinsmono",
          entryType: "article",
          title: "VINS-Mono: A Robust and Versatile Monocular Visual-Inertial State Estimator",
          authors: "Qin, Tong and Li, Peiliang and Shen, Shaojie",
          year: 2018,
          venue: "IEEE Transactions on Robotics",
          volume: "34",
          pages: "1004-1020",
          doi: "10.1109/TRO.2018.2853729",
          addedById: arif.id,
        },
        {
          tenantId,
          groupId: robotics.id,
          citationKey: "campos2021orbslam3",
          entryType: "article",
          title: "ORB-SLAM3: An Accurate Open-Source Library for Visual, Visual-Inertial, and Multimap SLAM",
          authors: "Campos, Carlos and Elvira, Richard and Rodriguez, Juan J. Gomez and Montiel, Jose M. M. and Tardos, Juan D.",
          year: 2021,
          venue: "IEEE Transactions on Robotics",
          volume: "37",
          pages: "1874-1890",
          doi: "10.1109/TRO.2021.3075644",
          addedById: arif.id,
        },
        {
          tenantId,
          groupId: robotics.id,
          citationKey: "leutenegger2015okvis",
          entryType: "article",
          title: "Keyframe-Based Visual-Inertial Odometry Using Nonlinear Optimization",
          authors: "Leutenegger, Stefan and Lynen, Simon and Bosse, Michael and Siegwart, Roland and Furgale, Paul",
          year: 2015,
          venue: "International Journal of Robotics Research",
          volume: "34",
          pages: "314-334",
          doi: "10.1177/0278364914554813",
          addedById: kamal.id,
        },
        {
          tenantId,
          groupId: robotics.id,
          citationKey: "delmerico2018benchmark",
          entryType: "inproceedings",
          title: "A Benchmark Comparison of Monocular Visual-Inertial Odometry Algorithms for Flying Robots",
          authors: "Delmerico, Jeffrey and Scaramuzza, Davide",
          year: 2018,
          venue: "IEEE International Conference on Robotics and Automation",
          pages: "2502-2509",
          doi: "10.1109/ICRA.2018.8460664",
          addedById: arif.id,
        },
      ])
      .returning();

    const [uavP1, uavP2, , uavP4] = await tx
      .insert(s.reviewStudies)
      .values([
        {
          tenantId,
          reviewId: uavReview.id,
          referenceId: refVins.id,
          paperCode: "P001",
          pool: "formal",
          sourceSearchId: uavSearchIeee.id,
          discoveryMethod: "database",
          isPrimary: true,
          isFoundational: true,
          isReview: false,
          abstract: "A tightly coupled, nonlinear optimization-based monocular visual-inertial state estimator validated on MAV flight.",
          readingStatus: "included",
          screeningStage: "full_text",
          finalDecision: "included",
          fullTextStatus: "retrieved",
          rqIds: [uavRq1.id, uavRq2.id],
          passCompleted: 4,
          relevance: "high",
          relevanceReason: "Core monocular optimization baseline validated on real UAV flight.",
          authorsLimitations: "Scale observability depends on sufficient IMU excitation; loop closure adds compute overhead.",
          futureWork: "Tightly integrate onboard power telemetry and low-light visual front-ends.",
          criticalObservation: "Strong accuracy on EuRoC MAV, but power consumption is not measured on embedded flight hardware.",
          debateEvidence: "Feature-based optimization vs. direct/learning-based estimators under aggressive motion.",
          potentialGap: "Standardized reporting of energy consumption alongside trajectory accuracy on comparable UAV hardware.",
          supportingPapersNote: "P004 confirms inconsistent benchmark conditions across VIO comparisons.",
          addedById: arif.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          referenceId: refOrb.id,
          paperCode: "P002",
          pool: "formal",
          sourceSearchId: uavSearchIeee.id,
          discoveryMethod: "database",
          isPrimary: true,
          isFoundational: true,
          isReview: false,
          abstract: "An accurate open-source library for visual, visual-inertial, and multimap SLAM with monocular, stereo, and RGB-D cameras.",
          readingStatus: "not_screened",
          screeningStage: "title_abstract",
          finalDecision: "pending",
          fullTextStatus: "unknown",
          addedById: arif.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          referenceId: refOkvis.id,
          paperCode: "P003",
          pool: "formal",
          sourceSearchId: uavSearchIeee.id,
          discoveryMethod: "database",
          isPrimary: true,
          isFoundational: true,
          isReview: false,
          abstract: "Keyframe-based visual-inertial odometry evaluated on non-aerial platforms prior to the 2018 window.",
          readingStatus: "excluded",
          screeningStage: "full_text",
          finalDecision: "excluded_ft",
          fullTextStatus: "retrieved",
          exclusionCriterionId: uavEc1.id,
          exclusionReason: "Published before 2018 window and not UAV-specific.",
          addedById: kamal.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          referenceId: refBench.id,
          paperCode: "P004",
          pool: "exploratory",
          discoveryMethod: "related",
          isPrimary: false,
          isFoundational: false,
          isReview: true,
          abstract: "Benchmark comparison of monocular VIO algorithms on flying robots.",
          readingStatus: "background_only",
          screeningStage: "title_abstract",
          finalDecision: "background_only",
          fullTextStatus: "retrieved",
          addedById: arif.id,
        },
        {
          tenantId: bioTenantId,
          reviewId: bioReview.id,
          referenceId: refBioFold.id,
          paperCode: "P001",
          pool: "formal",
          sourceSearchId: bioSearch.id,
          discoveryMethod: "database",
          isPrimary: true,
          isFoundational: true,
          isReview: false,
          readingStatus: "not_screened",
          screeningStage: "title_abstract",
          finalDecision: "pending",
          fullTextStatus: "unknown",
          addedById: bioRes.id,
        },
      ])
      .returning();

    // Seed 1 blinded Stage 1 vote from Arif on P002 so dual-blind blinding & conflicts work immediately
    await tx.insert(s.reviewScreeningVotes).values({
      tenantId,
      reviewId: uavReview.id,
      studyId: uavP2.id,
      stage: "title_abstract",
      reviewerId: arif.id,
      vote: "include",
      reason: "Directly compares visual-inertial SLAM on aerial datasets.",
    });

    // Phase 3 seeded extraction schema (UAV/VIO 16 columns), values, lineage, existing reviews & gaps
    const uavFields = await tx
      .insert(s.reviewExtractionFields)
      .values(templateFieldRows(tenantId, uavReview.id, "uav_vio"))
      .returning();
    const fieldByKey = new Map(uavFields.map((f) => [f.key, f.id]));

    await tx.insert(s.reviewExtractionValues).values([
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("research_objective")!,
        status: "extracted",
        value: "Estimate 6-DoF UAV motion in GPS-denied environments using tightly coupled monocular vision and IMU.",
        sourceLocation: "Section I, p. 1004",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("method_algorithm")!,
        status: "extracted",
        value: "Sliding-window nonlinear optimization VIO with online loop closure",
        sourceLocation: "Section IV, p. 1007",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("vio_category")!,
        status: "extracted",
        value: "Feature-based",
        sourceLocation: "Section III, p. 1006",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("hardware_platform")!,
        status: "extracted",
        value: "Intel i7 NUC & DJI Matrice onboard platform",
        conditionNote: "Onboard real-time flight test",
        sourceLocation: "Section VI, p. 1011",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("dataset_environment")!,
        status: "extracted",
        value: "EuRoC MAV; indoor & outdoor flights",
        sourceLocation: "Table II, p. 1012",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("uav_deployment")!,
        status: "extracted",
        value: "Real UAV flight test",
        sourceLocation: "Section VI-C, p. 1014",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("localization_accuracy")!,
        status: "extracted",
        value: "0.15",
        unit: "m RMSE",
        conditionNote: "EuRoC MH_01_easy, Intel i7",
        sourceLocation: "Table II, p. 1012",
        isPilot: true,
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("power_consumption")!,
        status: "nr",
        sourceLocation: "Checked §VI & Tables I–III — not reported",
        updatedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        fieldId: fieldByKey.get("memory_usage")!,
        status: "na",
        sourceLocation: "Memory profiling not evaluated in this benchmark protocol",
        updatedById: arif.id,
      },
    ]);

    // Link P004 citation provenance to P001
    await tx
      .update(s.reviewStudies)
      .set({ seededFromStudyId: uavP1.id })
      .where(
        eq(s.reviewStudies.id, uavP4.id),
      );

    await tx.insert(s.reviewExistingReviews).values([
      {
        tenantId,
        reviewId: uavReview.id,
        title: "A Comprehensive Survey on Visual-Inertial Odometry for General Robotics",
        authorsYear: "Huang et al. (2019)",
        reviewType: "narrative_survey",
        publicationYear: 2019,
        coverageStartYear: 2007,
        coverageEndYear: 2017,
        databasesSearched: "IEEE Xplore, Google Scholar",
        criteriaSummary: "Narrative overview without formal eligibility criteria",
        limitations: "Stops at 2017 and omits UAV-specific energy/embedded constraints.",
        overlapDecision: "outdated_coverage",
        matrixCells: {
          "UAV-specific?": "No",
          "Embedded hardware?": "No",
          "Accuracy comparison?": "Yes",
          "Energy analysis?": "No",
        },
        createdById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP4.id,
        title: "A Benchmark Comparison of Monocular Visual-Inertial Odometry Algorithms for Flying Robots",
        authorsYear: "Delmerico & Scaramuzza (2018)",
        reviewType: "systematic_review",
        publicationYear: 2018,
        coverageStartYear: 2014,
        coverageEndYear: 2017,
        databasesSearched: "IEEE Xplore, ICRA/IROS proceedings",
        criteriaSummary: "Open-source monocular VIO estimators evaluated on EuRoC",
        limitations: "Evaluates CPU time and accuracy but omits power/energy measurement.",
        overlapDecision: "omits_dimension",
        matrixCells: {
          "UAV-specific?": "Yes",
          "Embedded hardware?": "Yes",
          "Accuracy comparison?": "Yes",
          "Energy analysis?": "No",
        },
        createdById: arif.id,
      },
    ]);

    const [gap1, gap2] = await tx
      .insert(s.reviewGaps)
      .values([
        {
          tenantId,
          reviewId: uavReview.id,
          title: "Limited real-UAV power and energy reporting under comparable hardware",
          cautiousFormulation:
            "Several VIO studies report trajectory accuracy and CPU timing, while fewer measure actual power/energy consumption on standardized embedded UAV hardware.",
          debateSignal: "Inconsistent evaluation",
          previousReviewsChecked: "Huang (2019) and Delmerico (2018) did not synthesize energy consumption.",
          importanceNote: "Flight endurance directly limits autonomous inspection and rescue missions.",
          scopeNote: "Directly addressed by RQ3 and RQ4.",
          status: "verified",
          createdById: arif.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          title: "Degradation under aggressive low-light micro-UAV flight",
          cautiousFormulation:
            "One examined study notes increased drift under rapid motion and low illumination; further studies should be checked before generalizing.",
          debateSignal: "Repeated limitations",
          previousReviewsChecked: "Pending check against recent event-camera VIO surveys.",
          importanceNote: "Relevant for indoor disaster response.",
          scopeNote: "Covered under robustness conditions (RQ2).",
          status: "candidate",
          createdById: arif.id,
        },
      ])
      .returning();

    await tx.insert(s.reviewGapLinks).values([
      { tenantId, reviewId: uavReview.id, gapId: gap1.id, studyId: uavP1.id, stance: "supports", note: "Reports accuracy and flight test, but energy is NR." },
      { tenantId, reviewId: uavReview.id, gapId: gap1.id, studyId: uavP4.id, stance: "supports", note: "Benchmarks latency across embedded boards without energy meters." },
      { tenantId, reviewId: uavReview.id, gapId: gap1.id, studyId: uavP2.id, stance: "challenges", note: "Check if follow-up evaluations add onboard power benchmarks." },
      { tenantId, reviewId: uavReview.id, gapId: gap2.id, studyId: uavP1.id, stance: "supports", note: "Notes sensitivity to low-texture and aggressive motion." },
    ]);

    // Release 4: sample primary & archived candidate directions for Exploration workspace
    const [uavDirPrimary] = await tx
      .insert(s.reviewDirections)
      .values([
        {
          tenantId,
          reviewId: uavReview.id,
          title: "Resource-constrained UAV VIO",
          problemStatement:
            "Evaluating accuracy, latency, and energy trade-offs of VIO algorithms on small embedded aerial robots.",
          status: "primary",
          selectionRationale: "Strongest balance of primary evidence access, flight-test relevance, and clear gap beyond Delmerico (2018).",
          dimensions: {
            importance: "Safe autonomous flight without GPS depends on low-power onboard estimation.",
            researchability: "Strong corpus across ICRA, IROS, and IEEE RA-L.",
            feasibility: "Manageable scope within our semester timeline.",
            scope: "Focused on aerial multi-rotor platforms (2018–2026).",
            contribution: "Adds energy and embedded deployment synthesis omitted by prior surveys.",
            interest: "Directly aligned with our robotics lab hardware.",
            problemUnderstanding: "Small UAVs need accurate pose estimation on tight compute and battery budgets.",
            existingResearchNotes: "Huang (2019) and Delmerico (2018) stop at 2017 and omit power/energy.",
            contributionSummary: "Unified taxonomy and accuracy–efficiency–energy comparison.",
          },
          position: 0,
          createdById: arif.id,
        },
        {
          tenantId,
          reviewId: uavReview.id,
          title: "Event-camera SLAM for ground vehicles",
          problemStatement: "High-speed neuromorphic SLAM benchmarks on automotive and wheeled platforms.",
          status: "archived",
          archivedAt: daysFromNow(-6),
          dimensions: {
            importance: "Promising for high-speed robustness under motion blur.",
            researchability: "Smaller set of standardized automotive datasets.",
            feasibility: "Less aligned with available team testbeds.",
            scope: "Broader vehicle class overlaps existing neuromorphic surveys.",
            contribution: "Unclear differentiation from recent event-vision reviews.",
            interest: "Secondary interest for future follow-up study.",
          },
          position: 1,
          createdById: arif.id,
        },
      ])
      .returning();

    await tx
      .update(s.literatureReviews)
      .set({ primaryDirectionId: uavDirPrimary.id })
      .where(eq(s.literatureReviews.id, uavReview.id));

    await tx.insert(s.reviewDirectionStudies).values([
      {
        tenantId,
        reviewId: uavReview.id,
        directionId: uavDirPrimary.id,
        studyId: uavP1.id,
        relevance: "high",
        observation: "Core flight-test benchmark missing energy telemetry.",
        addedById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        directionId: uavDirPrimary.id,
        studyId: uavP4.id,
        relevance: "high",
        observation: "Closest prior benchmark comparison (stops at 2017).",
        addedById: arif.id,
      },
    ]);

    // Phase 4 seeded submission package checklist, quality rubric/assessments, taxonomy & target venues
    await tx.insert(s.reviewChecklists).values(submissionPackageChecklistRows(uavReview.id));

    const uavQaCriteria = await tx
      .insert(s.reviewQualityCriteria)
      .values(defaultQualityCriteriaRows(tenantId, uavReview.id))
      .returning();
    await tx.insert(s.reviewQualityAssessments).values(
      uavQaCriteria.map((c, idx) => ({
        tenantId,
        reviewId: uavReview.id,
        studyId: uavP1.id,
        criterionId: c.id,
        judgment: idx < 5 ? ("yes" as const) : idx < 7 ? ("partial" as const) : ("yes" as const),
        note: idx === 5 ? "Open-source code available; hardware power telemetry omitted." : null,
        assessedById: arif.id,
      })),
    );

    const [taxFeature] = await tx
      .insert(s.reviewTaxonomyNodes)
      .values([
        { tenantId, reviewId: uavReview.id, name: "Feature-based VIO", description: "Tracks sparse visual features across keyframes", position: 0 },
        { tenantId, reviewId: uavReview.id, name: "Direct VIO", description: "Minimizes photometric error directly", position: 1 },
        { tenantId, reviewId: uavReview.id, name: "Hybrid / Learning VIO", description: "Combines geometric estimation with neural modules", position: 2 },
      ])
      .returning();
    await tx.insert(s.reviewStudyTaxonomy).values({
      tenantId,
      reviewId: uavReview.id,
      studyId: uavP1.id,
      nodeId: taxFeature.id,
    });

    await tx.insert(s.reviewTargetVenues).values([
      {
        tenantId,
        reviewId: uavReview.id,
        venueId: ieeeAccess.id,
        name: ieeeAccess.name,
        venueType: ieeeAccess.type,
        website: ieeeAccess.url,
        acceptsReviews: "yes",
        indexingStatus: ieeeAccess.indexingNote,
        feeNote: ieeeAccess.openAccessFeeNote,
        methodExpectations: ieeeAccess.methodExpectations,
        status: "primary",
        scopeFit: "Broad engineering audience; accepts systematic reviews on UAV navigation.",
        createdById: arif.id,
      },
      {
        tenantId,
        reviewId: uavReview.id,
        name: "Robotics and Autonomous Systems",
        venueType: "journal",
        website: "https://www.sciencedirect.com/journal/robotics-and-autonomous-systems",
        acceptsReviews: "conditional",
        indexingStatus: "SCIE, Scopus",
        feeNote: "Hybrid (subscription free; OA APC optional)",
        scopeFit: "Strong fit for aerial robotics perception and VIO comparisons.",
        status: "shortlisted",
        createdById: kamal.id,
      },
    ]);

    // Phase 5 seeded review comment with @mention
    const [reviewMentionComment] = await tx
      .insert(s.comments)
      .values({
        reviewId: uavReview.id,
        authorId: kamal.id,
        body: `@[Arif Hasan] please verify energy reporting columns for P001 before locking the protocol.`,
      })
      .returning();
    await tx.insert(s.commentMentions).values({
      commentId: reviewMentionComment.id,
      userId: arif.id,
    });
  });

  log("\n✅ Done! Sample logins (password for all: password123):");
  log("   admin@lab.test       → Super-admin + default workspace admin (2FA key:");
  log(`                          ${DEMO_ADMIN_TOTP_SECRET}, or \`npm run demo:code\`)`);
  log("   kamal@lab.test       → Supervisor (default / Network Security Lab)");
  log("   nusrat@lab.test      → Supervisor (default / Applied AI Lab)");
  log("   arif@lab.test        → Researcher (default)");
  log("   sadia@lab.test, tanvir@lab.test, mim@lab.test → Researchers (default)");
  log("   bio-admin@bio.test   → BioAI Lab admin (2FA enabled, NOT super-admin)");
  log("   bio-sup@bio.test     → Supervisor (bio-lab / Genomics Group)");
  log("   bio-res@bio.test     → Researcher (bio-lab)");
  log("   dual@lab.test        → Researcher (default) + Supervisor (bio-lab)");
}
