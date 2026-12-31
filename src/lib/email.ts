// =============================================================
// EMAIL — the one place that sends email.
//
//   await sendEmail({ to, subject, text, html });
//   sendEmailLater({ ... })   // after the response, with after()
//
// Modes (see emailMode() in src/lib/config.ts):
//   smtp   → nodemailer sends through your SMTP server (Gmail app
//            password today; Resend's SMTP later, by changing env only)
//   outbox → saved in the email_outbox table and printed to the server
//            log (development and the tests: no real email leaves)
//   off    → live site without SMTP settings: nothing is sent
//
// A failed send is written to the security log and never crashes the request.
// =============================================================

import "server-only";
import { after } from "next/server";
import nodemailer, { type Transporter } from "nodemailer";
import { db } from "@/db";
import { emailOutbox } from "@/db/schema";
import { absoluteUrl, emailMode } from "./config";
import { logSecurityEvent } from "./security-log";

export type Email = { to: string; subject: string; text: string; html: string; unsubscribeUrl?: string };

let transporter: Transporter | null = null;
function smtp() {
  // One connection setup per server instance, reused for every email
  transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: Number(process.env.SMTP_PORT) === 465, // 465 = TLS from the start; 587 upgrades with STARTTLS
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

// Email header injection: a line break in a subject or address could add
// extra headers (e.g. a hidden Bcc). Nodemailer already guards against this;
// we also strip line breaks ourselves.
const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

// Don't print whole links (they contain one-time tokens) to the server log
const redact = (value: string) => value.replace(/(\/(?:verify-email|reset-password|unsubscribe)\/)[\w.-]+/g, "$1[token]");

export async function sendEmail(email: Email): Promise<{ ok: true } | { ok: false; error: string }> {
  const to = oneLine(email.to);
  const subject = oneLine(email.subject);
  const mode = emailMode();
  try {
    if (mode === "smtp") {
      await smtp().sendMail({
        from: process.env.EMAIL_FROM,
        to,
        subject,
        text: email.text,
        html: email.html,
        // Mail apps show their own "Unsubscribe" button; one click POSTs to /api/unsubscribe/<token>
        ...(email.unsubscribeUrl && {
          list: { unsubscribe: email.unsubscribeUrl.replace("/unsubscribe/", "/api/unsubscribe/") },
          headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        }),
      });
    } else if (mode === "outbox") {
      await db.insert(emailOutbox).values({ to, subject, text: email.text, html: email.html });
      console.log(`📧 [outbox] To: ${to} | ${subject}\n${redact(email.text)}`);
    } else {
      console.log(`📧 [email off] Not sent (no SMTP settings): "${subject}"`);
    }
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error("Email failed:", error);
    // The detail names the subject and the error, never the body (it may hold a link)
    await logSecurityEvent({ type: "email_failed", email: to, detail: `${subject}: ${error}`.slice(0, 300) });
    return { ok: false, error };
  }
}

// Send after the response has gone to the browser, so the page never waits
// for the mail server. (after() is best-effort: fine for notifications.)
export function sendEmailLater(email: Email | Promise<Email | null>) {
  after(async () => {
    const ready = await email;
    if (ready) await sendEmail(ready);
  });
}

// ---------- Templates ----------
// Plain, readable HTML plus a text version. Every value put into the HTML is
// escaped. Links are built only from APP_URL (see absoluteUrl).

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type EmailContent = {
  to: string;
  subject: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; path: string };
  footer?: string;
  // A one-click unsubscribe link for this email type
  unsubscribePath?: string;
  // Explicit workspace name (defaults to the platform name)
  tenantName?: string;
};

export async function renderEmail(content: EmailContent): Promise<Email> {
  const labName = content.tenantName ?? "ResearchHub";
  const link = content.button ? absoluteUrl(content.button.path) : null;
  const unsubscribe = content.unsubscribePath ? absoluteUrl(content.unsubscribePath) : null;
  const footer = content.footer ?? "You're receiving this because you have an account.";

  const text = [
    content.heading,
    "",
    ...content.paragraphs.flatMap((p) => [p, ""]),
    ...(content.button && link ? [`${content.button.label}: ${link}`, ""] : []),
    "—",
    `${labName}. ${footer}`,
    ...(unsubscribe ? [`Unsubscribe: ${unsubscribe}`] : []),
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;padding:24px">
<p style="font-size:14px;font-weight:600;color:#4f46e5;margin:0 0 16px">${escapeHtml(labName)}</p>
<div style="background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:24px">
<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(content.heading)}</h1>
${content.paragraphs.map((p) => `<p style="font-size:14px;line-height:1.6;margin:0 0 12px;white-space:pre-line">${escapeHtml(p)}</p>`).join("\n")}
${link && content.button ? `<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px;display:inline-block">${escapeHtml(content.button.label)}</a></p>
<p style="font-size:12px;color:#64748b;word-break:break-all">Or copy this link: ${escapeHtml(link)}</p>` : ""}
</div>
<p style="font-size:12px;color:#64748b;margin:16px 0 0">${escapeHtml(footer)}${unsubscribe ? ` <a href="${escapeHtml(unsubscribe)}" style="color:#64748b">Unsubscribe</a>` : ""}</p>
</div></body></html>`;

  return { to: content.to, subject: content.subject, text, html, unsubscribeUrl: unsubscribe ?? undefined };
}
