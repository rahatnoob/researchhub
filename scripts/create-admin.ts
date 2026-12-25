// =============================================================
// npm run create-admin            → on the LIVE database (.env.production.local)
// npm run create-admin -- --local → on your local.db (.env)
//
// The live site starts with no users. This creates the first admin
// (or promotes an existing account). It asks for a name, an email and a
// password; the password is hidden while you type and asked twice.
// =============================================================

import readline from "node:readline";
import { z } from "zod";
import { loadEnv } from "./load-env";

const ADMIN_PASSWORD_MIN = 12;

// ONE readline for the whole script. Its line iterator keeps lines that
// arrive early (e.g. pasted all at once), so no answer is ever lost.
// While `hidden` is true, what you type isn't echoed: readline prints every
// key through _writeToOutput, so we simply print nothing then.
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

// Like ask(), but what you type isn't shown on screen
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
  // Imported after the env file is loaded, so they connect to the right database
  const { eq } = await import("drizzle-orm");
  const { db } = await import("../src/db/index");
  const { users } = await import("../src/db/schema");
  const { NewPasswordSchema, hashPassword } = await import("../src/lib/passwords");
  const { PWNED_MESSAGE, isPasswordPwned } = await import("../src/lib/pwned");

  console.log("\nCreate an admin account for ResearchHub\n");

  const name = await ask("Full name: ");
  if (name.length < 2 || name.length > 80) throw new Error("The name must be 2–80 characters.");

  const emailResult = z.email().max(254).safeParse((await ask("Email: ")).toLowerCase());
  if (!emailResult.success) throw new Error("That isn't a valid email address.");
  const email = emailResult.data;

  const [existing] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, email));
  if (existing) {
    const answer = await ask(`${email} already has an account (${existing.role}). Make it an admin? (y/N) `);
    if (answer.toLowerCase() !== "y") {
      console.log("Nothing changed.");
      return;
    }
    await db.update(users).set({ role: "admin", disabled: false }).where(eq(users.id, existing.id));
    console.log(`✅ ${email} is now an admin. They log in with their existing password.`);
    return;
  }

  const password = await askHidden(`Password (at least ${ADMIN_PASSWORD_MIN} characters, a letter and a number): `);
  // Admins get a longer minimum than everyone else (12 instead of 10)
  if (password.length < ADMIN_PASSWORD_MIN) throw new Error(`The password must be at least ${ADMIN_PASSWORD_MIN} characters.`);
  const checked = NewPasswordSchema.safeParse(password);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  if ((await askHidden("Type the password again: ")) !== password) throw new Error("The passwords don't match.");
  // Refuse passwords known from data breaches (allowed if the check can't be reached)
  const pwned = await isPasswordPwned(password);
  if (pwned.breached) throw new Error(PWNED_MESSAGE);
  if (!pwned.checked && (process.env.PWNED_CHECK ?? "on") === "on") console.warn("⚠️  The leaked-password check couldn't be reached; the password was allowed.");

  await db.insert(users).values({
    name,
    email,
    role: "admin",
    passwordHash: await hashPassword(password),
    emailVerifiedAt: new Date(), // the person running this script owns the address
  });
  console.log(`✅ Admin ${email} created. Log in at your site's /login page.`);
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
