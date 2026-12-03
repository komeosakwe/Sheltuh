import type { AdminEmailPreview, AdminEmailSendResult } from "@/lib/api/types";
import { manualEmailTemplates, parseManualEmail } from "../admin-email-templates";
import { requireAdmin } from "../auth";
import type { EmailMessage } from "../email";
import { redactForLog } from "../email-address";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds, type RateWindow } from "../http";
import type { Handler } from "../route";

/**
 * Emails an admin sends by hand to one address, from /admin/emails/send
 * (docs/architecture.md, "Hand-sent admin emails"): pick a template
 * (lib/server/admin-email-templates.ts), fill in its fields, preview, send.
 * Sent at once with deps.sendEmail, not through the outbox (as invites are),
 * so a failure is the admin's to retry. The recipient and the body are never
 * logged; no record is kept beyond the per-admin rate-limit counter.
 */
export const MANUAL_EMAIL_LIMIT = { bucket: "admin_manual_emails", hits: 20, window: "1 hour" as RateWindow } as const;

/** What a failed send says: nothing was sent (no SMTP, or the server refused it). */
export const MANUAL_EMAIL_UNAVAILABLE = "The email wasn’t sent. Email sending may not be set up here, or the mail server refused it. Try again later.";

/** The HTML with each inline image (`cid:`) as a data URL, so the preview shows it as the inbox will. */
function previewHtml(message: EmailMessage): string {
  let html = message.html;
  for (const image of message.inlineImages ?? []) {
    html = html.replaceAll(`cid:${image.cid}`, `data:${image.contentType};base64,${image.content.toString("base64")}`);
  }
  return html;
}

/** GET /api/admin/email-templates — admin. The templates and their fields (no builders). */
export const adminListEmailTemplates: Handler = async (req, _params, { verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  return okPrivate({ items: manualEmailTemplates() });
};

/**
 * POST /api/admin/email-templates/preview {templateId, to, fields} — admin.
 * The email as it would be sent: {subject, html, text}. Nothing is sent or
 * stored. `to` may be left empty here (checked when given). 400 fieldErrors (`templateId`, `to`, `fields.<name>`).
 */
export const adminPreviewEmailTemplate: Handler = async (req, _params, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  const message = parseManualEmail(await readJson(req), { toOptional: true }).build(deps.siteUrl());
  const preview: AdminEmailPreview = { subject: message.subject, html: previewHtml(message), text: message.text };
  return okPrivate(preview);
};

/**
 * POST /api/admin/email-templates/send {templateId, to, fields} — admin.
 * Builds the email on the server (the client's subject or HTML are never
 * used) and sends it once, now. 200 {sent: true, to, subject}; 400
 * fieldErrors; 429 over the admin's allowance (20 an hour); 503 when it
 * couldn't be sent (no SMTP, or the server refused it: nothing was sent).
 */
export const adminSendEmailTemplate: Handler = async (req, _params, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const parsed = parseManualEmail(await readJson(req));
  const message = parsed.build(deps.siteUrl());

  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [admin.userId, MANUAL_EMAIL_LIMIT.bucket, MANUAL_EMAIL_LIMIT.hits, MANUAL_EMAIL_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests(
      `You’ve sent a lot of emails. You can send ${MANUAL_EMAIL_LIMIT.hits} an hour. Try again later.`,
      windowSeconds(MANUAL_EMAIL_LIMIT.window),
    );
  }

  try {
    await deps.sendEmail(message);
  } catch (err) {
    console.error("Admin email failed:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    throw new HttpError(503, MANUAL_EMAIL_UNAVAILABLE);
  }
  // Which template and which admin, never the address or the content.
  console.info(`Admin email sent: template ${parsed.template.id} by admin ${admin.userId}.`);
  const result: AdminEmailSendResult = { sent: true, to: parsed.to, subject: message.subject };
  return okPrivate(result);
};
