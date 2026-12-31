// =============================================================
// ACCOUNT & INVITE EMAILS — verification, password reset, change
// of email, security notices, and workspace invitations.
// Global account emails use tenantName: "ResearchHub" so they
// never query legacy app_settings.
// =============================================================

import "server-only";
import { createEmailToken } from "./email-tokens";
import { renderEmail, sendEmail, sendEmailLater } from "./email";

export async function sendVerificationEmail(user: { id: string; email: string; name: string }) {
  const token = await createEmailToken(user.id, "verify");
  return sendEmail(
    await renderEmail({
      tenantName: "ResearchHub",
      to: user.email,
      subject: "Confirm your email address",
      heading: `Welcome, ${user.name}`,
      paragraphs: ["Please confirm that this is your email address. The link works for 24 hours."],
      button: { label: "Confirm my email", path: `/verify-email/${token}` },
      footer: "If you didn't create an account, you can ignore this email.",
    }),
  );
}

export function sendResetEmailLater(user: { id: string; email: string }) {
  sendEmailLater(
    (async () => {
      const token = await createEmailToken(user.id, "reset");
      return renderEmail({
        tenantName: "ResearchHub",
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

export async function sendChangeEmailLinks(user: { id: string; email: string }, newEmail: string) {
  const token = await createEmailToken(user.id, "change_email", newEmail);
  const result = await sendEmail(
    await renderEmail({
      tenantName: "ResearchHub",
      to: newEmail,
      subject: "Confirm your new email address",
      heading: "Confirm your new email address",
      paragraphs: [`Click the button to use ${newEmail} for your account. The link works for 24 hours.`],
      button: { label: "Use this email", path: `/verify-email/${token}` },
      footer: "If you didn't ask for this, you can ignore this email.",
    }),
  );
  sendEmailLater(
    renderEmail({
      tenantName: "ResearchHub",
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

export function sendNoticeLater(to: string, subject: string, paragraphs: string[], tenantName = "ResearchHub") {
  sendEmailLater(
    renderEmail({
      tenantName,
      to,
      subject,
      heading: subject,
      paragraphs,
      button: { label: "Open my account", path: "/account" },
    }),
  );
}

export function sendTenantInviteEmail(opts: {
  to: string;
  tenantName: string;
  tenantSlug: string;
  inviterName: string;
  role: string;
}) {
  sendEmailLater(
    renderEmail({
      tenantName: opts.tenantName,
      to: opts.to,
      subject: `You're invited to join ${opts.tenantName}`,
      heading: `Join ${opts.tenantName} on ResearchHub`,
      paragraphs: [
        `${opts.inviterName} invited you to join ${opts.tenantName} as a ${opts.role}.`,
        "Log in or create an account with this email address to accept the invitation.",
      ],
      button: { label: `Join ${opts.tenantName}`, path: `/join/${opts.tenantSlug}` },
      footer: "If you weren't expecting this invitation, you can ignore this email.",
    }),
  );
}
