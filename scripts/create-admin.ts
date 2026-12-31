// =============================================================
// npm run create-admin            → on the LIVE database (.env.production.local)
// npm run create-admin -- --local → on your local.db (.env)
//
// Creates the first platform super-admin + default workspace admin
// (or promotes an existing account). Password input is hidden and asked twice.
// =============================================================

import readline from "node:readline";
import { z } from "zod";
import { loadEnv } from "./load-env";

const ADMIN_PASSWORD_MIN = 12;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let hidden = false;
const output = rl as unknown as { _writeToOutput: (text: string) => void };
const echo = output._writeToOutput.bind(rl);
output._writeToOutput = (text: string) => {
  if (!hidden) echo(text);
};

async function ask(question: string) {
  process.stdout.write(question);
  const next = await lines.next();
  if (next.done) throw new Error("No answer given.");
  return next.value.trim();
}

async function askHidden(question: string) {
  process.stdout.write(question);
  hidden = true;
  try {
    const next = await lines.next();
    if (next.done) throw new Error("No answer given.");
    return next.value;
  } finally {
    hidden = false;
    process.stdout.write("\n");
  }
}

async function main() {
  loadEnv();
  const { eq } = await import("drizzle-orm");
  const { db } = await import("../src/db/index");
  const { tenantMemberships, tenants, users } = await import("../src/db/schema");
  const { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } = await import("../src/db/backfill-multitenant");
  const { NewPasswordSchema, hashPassword } = await import("../src/lib/passwords");
  const { PWNED_MESSAGE, isPasswordPwned } = await import("../src/lib/pwned");

  console.log("\nCreate a platform super-admin account for ResearchHub\n");

  const name = await ask("Full name: ");
  if (name.length < 2 || name.length > 80) throw new Error("The name must be 2–80 characters.");

  const emailResult = z.email().max(254).safeParse((await ask("Email: ")).toLowerCase());
  if (!emailResult.success) throw new Error("That isn't a valid email address.");
  const email = emailResult.data;

  async function ensureDefaultTenantAndMembership(userId: string) {
    let [defaultTenant] = await db
      .select({ id: tenants.id, slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.slug, DEFAULT_TENANT_SLUG));

    if (!defaultTenant) {
      const existingTenants = await db.select({ id: tenants.id, slug: tenants.slug }).from(tenants).limit(1);
      if (existingTenants.length === 0) {
        const [created] = await db
          .insert(tenants)
          .values({
            id: DEFAULT_TENANT_ID,
            slug: DEFAULT_TENANT_SLUG,
            name: "ResearchHub",
            status: "active",
            createdById: userId,
          })
          .onConflictDoNothing()
          .returning({ id: tenants.id, slug: tenants.slug });
        defaultTenant = created;
      }
    }

    if (defaultTenant) {
      await db
        .insert(tenantMemberships)
        .values({
          tenantId: defaultTenant.id,
          userId,
          role: "admin",
          disabled: false,
        })
        .onConflictDoUpdate({
          target: [tenantMemberships.tenantId, tenantMemberships.userId],
          set: { role: "admin", disabled: false },
        });
    }
  }

  const [existing] = await db
    .select({ id: users.id, isSuperAdmin: users.isSuperAdmin })
    .from(users)
    .where(eq(users.email, email));
  if (existing) {
    const answer = await ask(
      `${email} already has an account (${existing.isSuperAdmin ? "super-admin" : "user"}). Make it a platform super-admin and default workspace admin? (y/N) `,
    );
    if (answer.toLowerCase() !== "y") {
      console.log("Nothing changed.");
      return;
    }
    await db.update(users).set({ isSuperAdmin: true, disabled: false }).where(eq(users.id, existing.id));
    await ensureDefaultTenantAndMembership(existing.id);
    console.log(`✅ ${email} is now a platform super-admin and default workspace admin. They log in with their existing password.`);
    return;
  }

  const password = await askHidden(`Password (at least ${ADMIN_PASSWORD_MIN} characters, a letter and a number): `);
  if (password.length < ADMIN_PASSWORD_MIN) throw new Error(`The password must be at least ${ADMIN_PASSWORD_MIN} characters.`);
  const checked = NewPasswordSchema.safeParse(password);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  if ((await askHidden("Type the password again: ")) !== password) throw new Error("The passwords don't match.");
  const pwned = await isPasswordPwned(password);
  if (pwned.breached) throw new Error(PWNED_MESSAGE);
  if (!pwned.checked && (process.env.PWNED_CHECK ?? "on") === "on") {
    console.warn("⚠️  The leaked-password check couldn't be reached; the password was allowed.");
  }

  const [created] = await db
    .insert(users)
    .values({
      name,
      email,
      isSuperAdmin: true,
      passwordHash: await hashPassword(password),
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });

  await ensureDefaultTenantAndMembership(created.id);
  console.log(`✅ Super-admin ${email} created. Log in at your site's /login page.`);
  console.log("   You'll be asked to set up two-step login (an authenticator app) on your first login.");
}

main()
  .then(() => {
    rl.close();
    process.exit(0);
  })
  .catch((err) => {
    console.error("❌", err instanceof Error ? err.message : err);
    process.exit(1);
  });
