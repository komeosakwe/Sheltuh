import type { AdminEmailTemplate, AdminEmailTemplateId } from "@/lib/api/types";
import type { EmailMessage } from "./email";
import {
  buildOrganiserBeyondTicketsEmail,
  buildOrganiserMeetingEmail,
  buildOrganiserNextStepsEmail,
} from "./onboarding-email";
import { fail, requireEmail } from "./validation";

/**
 * The emails an admin can send by hand, to one address, from
 * /admin/emails/send (lib/server/handlers/admin-email-templates.ts). Each is
 * an existing builder (lib/server/onboarding-email.ts) with a few plain-text
 * fields the admin fills in; the server builds the subject and body, so
 * nothing the client sends is used as HTML or as the subject.
 */
interface ManualTemplate extends AdminEmailTemplate {
  build(to: string, fields: Record<string, string>, siteUrl: string): EmailMessage;
}

/** Longest value any field takes: a first name, an event or a team member's name. */
export const MANUAL_FIELD_MAX_LENGTH = 80;

const firstName = (required: boolean) => ({
  name: "firstName",
  label: "Their first name",
  required,
  maxLength: MANUAL_FIELD_MAX_LENGTH,
});

const TEMPLATES: readonly ManualTemplate[] = [
  {
    id: "organiser-meeting",
    label: "After a meeting",
    description: "Thanks an organiser for meeting, recaps what Sheltüh offers and how to apply.",
    fields: [
      firstName(true),
      { name: "eventName", label: "Event or organisation", required: true, maxLength: MANUAL_FIELD_MAX_LENGTH },
      { name: "teamMemberName", label: "Your name", required: true, maxLength: MANUAL_FIELD_MAX_LENGTH },
    ],
    build: (to, f, siteUrl) =>
      buildOrganiserMeetingEmail({
        to,
        firstName: f.firstName,
        eventName: f.eventName,
        teamMemberName: f.teamMemberName,
        siteUrl,
      }),
  },
  {
    id: "organiser-next-steps",
    label: "Before your first event",
    description: "Listings, pricing, refunds, payouts and attendee privacy, for a newly approved organiser.",
    fields: [firstName(false)],
    build: (to, f, siteUrl) => buildOrganiserNextStepsEmail({ to, firstName: f.firstName || null, siteUrl }),
  },
  {
    id: "organiser-beyond-tickets",
    label: "Beyond tickets",
    description: "Discovery, promotion and insights: what Sheltüh does beyond selling tickets.",
    fields: [firstName(false)],
    build: (to, f, siteUrl) => buildOrganiserBeyondTicketsEmail({ to, firstName: f.firstName || null, siteUrl }),
  },
];

/** The templates' metadata, without their builders (GET /api/admin/email-templates). */
export function manualEmailTemplates(): AdminEmailTemplate[] {
  return TEMPLATES.map(({ id, label, description, fields }) => ({ id, label, description, fields: fields.map((f) => ({ ...f })) }));
}

// Control, invisible-format (bidi overrides, zero-width) and line/paragraph separator characters.
const DISALLOWED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * A preview or send request, checked: a known template, one plain address
 * (isPlainEmailAddress, as every stored address), and each of the template's
 * fields as trimmed plain text within its length, required ones present.
 * Fields the template doesn't have are ignored. 400 fieldErrors keyed
 * `templateId`, `to` and `fields.<name>`. `toOptional` (the preview): an
 * empty `to` is allowed (no builder shows the address), any other is checked.
 */
export function parseManualEmail(
  body: Record<string, unknown>,
  options: { toOptional?: boolean } = {},
): {
  template: AdminEmailTemplate;
  to: string;
  fields: Record<string, string>;
  build(siteUrl: string): EmailMessage;
} {
  const errors: Record<string, string> = {};
  const template = TEMPLATES.find((t) => t.id === (body.templateId as AdminEmailTemplateId));
  if (!template) errors.templateId = "Choose an email to send.";
  const blankTo = body.to === undefined || body.to === null || (typeof body.to === "string" && !body.to.trim());
  const to = options.toOptional && blankTo ? "" : requireEmail(body.to, "to", errors);

  const raw = body.fields ?? {};
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!given) errors.fields = "Fill in the email's details.";

  const fields: Record<string, string> = {};
  for (const field of template && given ? template.fields : []) {
    const key = `fields.${field.name}`;
    const value = given?.[field.name];
    if (value !== undefined && value !== null && typeof value !== "string") {
      errors[key] = "Enter text.";
      continue;
    }
    const trimmed = (value ?? "").trim();
    if (!trimmed) {
      if (field.required) errors[key] = "This field is required.";
      fields[field.name] = "";
      continue;
    }
    if (trimmed.length > field.maxLength) errors[key] = `Must be ${field.maxLength} characters or fewer.`;
    else if (DISALLOWED.test(trimmed)) errors[key] = "Remove line breaks and special characters.";
    fields[field.name] = trimmed;
  }

  if (Object.keys(errors).length > 0 || !template) fail(errors);
  return {
    template,
    to,
    fields,
    build: (siteUrl) => template.build(to, fields, siteUrl),
  };
}
