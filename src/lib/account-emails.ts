// =============================================================
// ACCOUNT EMAILS — verification, password reset, change of email
// and security notices. Each one is rendered with the lab name and
// links built from APP_URL (see src/lib/email.ts).
// =============================================================

import "server-only";
import { createEmailToken } from "./email-tokens";
import { renderEmail, sendEmail, sendEmailLater } from "./email";
import { getSettings } from "./settings";

// Sent after sign-up and by the "Resend link" button. Waits for the send,
// so the page can say whether it worked. The name isn't in it: anyone can sign
// up with someone else's address, and the name would carry their text there.
export async function sendVerificationEmail(user: { id: string; email: string }) {
  const token = await createEmailToken(user.id, "verify");
  return sendEmail(
    await renderEmail({
      to: user.email,
      subject: "Confirm your email address",
      heading: "Confirm your email address",
      paragraphs: ["Please confirm that this is your email address. The link works for 24 hours."],
      button: { label: "Confirm my email", path: `/verify-email/${token}` },
      footer: "If you didn't create an account, you can ignore this email.",
    }),
  );
}

// Forgot password. Sent AFTER the response, so the page takes the same
// time whether or not the account exists.
export function sendResetEmailLater(user: { id: string; email: string }) {
  sendEmailLater(
    (async () => {
      const token = await createEmailToken(user.id, "reset");
      return renderEmail({
        to: user.email,
        subject: "Reset your password",
        heading: "Reset your password",
        paragraphs: [
          "Someone (hopefully you) asked to reset the password for this account. The link works for 30 minutes and only once.",
        ],
        button: { label: "Choose a new password", path: `/reset-password/${token}` },
        footer: "If you didn't ask for this, you can ignore this email: your password stays the same.",
      });
    })(),
  );
}

// Change of email: the link goes to the NEW address, a notice to the OLD one.
// The new address may belong to a stranger, so the email says what was asked.
export async function sendChangeEmailLinks(user: { id: string; email: string }, newEmail: string) {
  const token = await createEmailToken(user.id, "change_email", newEmail);
  const { labName } = await getSettings(); // "ResearchHub" unless an admin renamed the site
  const result = await sendEmail(
    await renderEmail({
      to: newEmail,
      subject: "Confirm your new email address",
      heading: "Confirm your new email address",
      paragraphs: [
        `Someone asked to use this email address for their ${labName} account.`,
        "If this was you, click the button while logged in to that account. The link works for 24 hours.",
        "If this wasn't you, ignore this email. Nothing will change.",
      ],
      button: { label: "Use this email", path: `/verify-email/${token}` },
      footer: "You're receiving this because someone entered this address.",
    }),
  );
  sendEmailLater(
    renderEmail({
      to: user.email,
      subject: "Your email address is being changed",
      heading: "Your email address is being changed",
      paragraphs: [
        `Someone asked to change your account's email address to ${newEmail}. It only changes once the link sent to that address is clicked.`,
        "If this wasn't you, change your password now.",
      ],
      button: { label: "Open my account", path: "/account" },
    }),
  );
  return result;
}

// Simple notices ("your password was changed", "two-step login was reset")
export function sendNoticeLater(to: string, subject: string, paragraphs: string[]) {
  sendEmailLater(renderEmail({ to, subject, heading: subject, paragraphs, button: { label: "Open my account", path: "/account" } }));
}
