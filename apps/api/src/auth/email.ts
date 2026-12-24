import { SIGN_IN_LINK_MINUTES } from "@asklog-lms/contracts";
import type { AuthConfig } from "./config.js";

export interface SignInEmail {
  to: string;
  url: string;
}

export type SendSignInEmail = (email: SignInEmail) => Promise<void>;

/**
 * Links "sent" without an email provider (development and tests), newest
 * last. Tests read the link from here; nothing else does.
 */
export const unsentSignInEmails: SignInEmail[] = [];

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function signInEmailContent(url: string): { subject: string; text: string; html: string } {
  const subject = "Your sign-in link for asklog learn";
  const text = [
    "Open this link to sign in to asklog learn:",
    "",
    url,
    "",
    `It works once and expires in ${SIGN_IN_LINK_MINUTES} minutes.`,
    "If you did not ask for it, ignore this email: nobody can sign in without the link.",
  ].join("\n");
  const href = escapeHtml(url);
  const html = `<!doctype html>
<html><body style="margin:0;padding:32px 16px;background:#F6F5F1;font-family:Inter,Arial,sans-serif;color:#16181B">
<div style="max-width:440px;margin:0 auto;background:#FFFFFF;border:1px solid #E2DFD7;border-radius:14px;padding:32px">
<p style="margin:0 0 24px;font-size:20px;font-weight:600">Sign in to asklog learn</p>
<p style="margin:0 0 24px;font-size:16px;line-height:24px">Press the button to sign in. The link works once and expires in ${SIGN_IN_LINK_MINUTES} minutes.</p>
<a href="${href}" style="display:inline-block;background:#16181B;color:#F6F5F1;text-decoration:none;font-weight:600;font-size:16px;line-height:44px;padding:0 24px;border-radius:10px">Sign in</a>
<p style="margin:24px 0 0;font-size:14px;line-height:20px;color:#54585E">If you did not ask for this email, ignore it: nobody can sign in without the link.</p>
</div></body></html>`;
  return { subject, text, html };
}

/**
 * Sends through Resend's HTTP API. Without a key, production has no email
 * sign-in (null) and anywhere else the link is logged instead.
 */
export function createEmailSender(config: AuthConfig): SendSignInEmail | null {
  const { resendApiKey, emailFrom } = config;
  if (!resendApiKey) {
    if (config.production) return null;
    return async (email) => {
      unsentSignInEmails.push(email);
      if (unsentSignInEmails.length > 50) unsentSignInEmails.shift();
      if (process.env.NODE_ENV !== "test") console.log(`[auth] sign-in link for ${email.to}: ${email.url}`);
    };
  }
  return ({ to, url }) => sendEmail(resendApiKey, { from: emailFrom, to: [to], ...signInEmailContent(url) });
}

export interface Email {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
}

export async function sendEmail(resendApiKey: string, email: Email): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(email),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Resend refused the email: ${response.status} ${await response.text()}`);
}
