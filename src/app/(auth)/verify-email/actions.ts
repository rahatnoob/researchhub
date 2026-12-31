// =============================================================
// Confirming an emailed link: "verify my email" or "use my new email".
// The page only SHOWS a button; the change happens here, on POST, so an
// email scanner or a link preview that opens the page can't use the link.
// =============================================================
"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { consumeEmailToken, findEmailToken } from "@/lib/email-tokens";
import type { FormState } from "@/lib/form-state";
import { logSecurityEvent } from "@/lib/security-log";

export async function confirmEmailLink(_prev: FormState, formData: FormData): Promise<FormState> {
  const token = String(formData.get("token") ?? "").slice(0, 200);
  const found = await findEmailToken(token, ["verify", "change_email"]);
  if (!found.ok) return { message: "This link has expired or was already used." };

  const [user] = await db.select({ id: users.id, email: users.email, disabled: users.disabled }).from(users).where(eq(users.id, found.userId));
  if (!user || user.disabled) return { message: "This account can't be changed. Please contact your lab admin." };

  // Only the account's own login may use these links. Otherwise someone could
  // sign up with YOUR address, or ask to change their email to it, and have
  // you confirm it with one click.
  const current = await getCurrentUser();
  if (current?.id !== user.id) return { message: "Log in to the account this link was sent for, then open the link again." };

  if (found.purpose === "verify") {
    // consumeEmailToken refuses a token another request used a moment ago
    if (!(await consumeEmailToken(found.id))) return { message: "This link has expired or was already used." };
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
    await logSecurityEvent({ type: "email_verified", userId: user.id, email: user.email, detail: "Email verified with the emailed link" });
    revalidatePath("/", "layout");
    redirect("/dashboard?verified=1");
  }

  // change_email: only if the new address is still free when the link is clicked
  const newEmail = found.newEmail ?? "";
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, newEmail));
  if (taken) return { message: "Another account started using that email address, so it can't be changed." };
  const changed = await db.transaction(async (tx) => {
    if (!(await consumeEmailToken(found.id, tx))) return false;
    await tx.update(users).set({ email: newEmail, emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
    return true;
  }).catch(() => false); // the unique index on users.email is the final guard against a race
  if (!changed) return { message: "This link has expired or was already used, or the address is now taken." };
  await logSecurityEvent({ type: "email_changed", userId: user.id, email: newEmail, detail: `Email changed from ${user.email}` });
  revalidatePath("/", "layout");
  redirect("/account?email-changed=1");
}
