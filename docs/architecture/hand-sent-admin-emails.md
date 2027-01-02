[Architecture index](README.md)

## Hand-sent admin emails

`/admin/emails/send` (linked from Emails and the admin hub): an admin picks a
template, fills in its fields and the address, checks a live preview, confirms,
and the email goes to that one address at once.

- **Templates** (`lib/server/admin-email-templates.ts`): B1 "after a meeting"
  (`organiser-meeting`: first name, event or organisation, the sender's own
  name, all required), A3 "before your first event" (`organiser-next-steps`)
  and A4 "beyond tickets" (`organiser-beyond-tickets`), first name optional.
  Each is an existing builder in `lib/server/onboarding-email.ts`. Field
  values are plain text, trimmed, at most 80 characters, with no control,
  invisible-format or line-separator characters; the builders escape them.
- **Endpoints** (`lib/server/handlers/admin-email-templates.ts`, admin only,
  `private, no-store`): `GET /api/admin/email-templates` (metadata, no
  builders); `POST …/preview {templateId, to, fields}` → `{subject, html,
  text}` with inline images as data URLs, nothing sent (`to` may be empty
  here); `POST …/send` → `{sent: true, to, subject}`. The server builds the
  subject and body from the template; the client never supplies either. The
  address must be one plain address (`isPlainEmailAddress`). 400 fieldErrors
  `templateId`, `to`, `fields.<name>`.
- **Sending** goes straight through `deps.sendEmail`, not the outbox (as
  invites do): no retry, so a failure is a 503 the admin sees (no SMTP, or the
  server refused it). 20 sends an hour per admin (`take_rate_limit`, bucket
  `admin_manual_emails`), then 429.
- **No record** beyond that counter: no table stores hand-sent emails. A send
  logs the template id and the admin's user id only, never the address or the
  content.
- The preview iframe is `sandbox=""` (no scripts, no same-origin, links inert).

