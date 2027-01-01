import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Linking, Pressable, StyleSheet, View } from "react-native";
import { ApiError, isRouteMissing, type ApiClient } from "~/api/client";
import { getEventBySlug, NotFoundError } from "~/api/events";
import { reportAlbumPhoto } from "~/api/event-album";
import { reportEventChatMessage } from "~/api/event-chat";
import { blockMember, reportEvent, reportMember } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { PageAction, SettingsScreen } from "~/fan/account/SettingsScreen";
import { albumErrorText, albumFailure } from "~/fan/album/album-errors";
import { existingAlbum } from "~/fan/album/album-feed";
import { REPORT_HIDDEN, REPORT_PHOTO, REPORT_REVIEW } from "~/fan/album/album-words";
import {
  endSentence,
  EVENT_PHOTO_REPORT_REASONS,
  EVENT_REPORT_REASONS,
  eventAlbumReportHidesAtOnce,
  reportEventHref,
  SUPPORT_EMAIL,
  type EventReportReason,
  type PhotoReportReason,
  type ReportReason,
} from "~/shared";
import { brand, figma, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DialogSheet } from "~/ui/DialogSheet";
import { openSitePage, privacyUrl, siteUrl } from "~/ui/legal";
import { ResultScreen } from "~/ui/ResultScreen";
import { StateMessage } from "~/ui/StateMessage";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { BLOCK_BODY, REPORT_MESSAGE, REPORT_NOTE, REPORT_SENT_BODY, REPORT_SENT_TITLE } from "~/fan/chat/chat-words";
import { peopleStore, type AlbumPhotoSubject, type ChatMessageSubject, type EventSubject, type MemberSubject } from "./people-store";

/** The website's reasons, in its order (components/messages/ReportDialog.tsx). */
export const REPORT_REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: "harassment", label: "Harassment or bullying" },
  { value: "spam", label: "Spam or a scam" },
  { value: "inappropriate", label: "Sexual or offensive content" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "other", label: "Something else" },
];
export const DETAILS_MAX = 1000;
export const REASON_ERROR = "Choose a reason.";
/** H10's words for a person rather than an event's host. Reports are read by admins only (app/api/reports). */
export const reportSentBody = (first: string) => `The Sheltüh team reviews every report within 2 days. ${first} won’t see your name.`;
/** H10's words. */
export const EVENT_REPORT_SENT = "The Sheltüh team reviews every report within 2 days. The host won’t see your name.";
const REPORT_FAILED = "Couldn’t send your report. Try again.";
/** The event can't be reported from here (it's off the site, or the server doesn't take event reports yet). */
export const EMAIL_INSTEAD = "We can’t take this report in the app right now. Send it by email instead.";
export const EMAIL_REPORT = "Email this report";
export const NO_MAIL_APP = `Couldn’t open your email app. Write to ${SUPPORT_EMAIL}.`;

/** A report's own words and where it goes: about a member (U3), or an event (H9). */
interface ReportKind<R extends string> {
  title: string;
  subtitle: string;
  reasons: readonly { value: R; label: string }[];
  /** The sent page's line, or the line for the reason given. */
  sent: string | ((reason: R) => string);
  /** The sent page's title, when it isn't H10's "Thanks for telling us". */
  sentTitle?: string;
  /** A line under the details ("We won't tell…"). */
  note?: string;
  send: (api: ApiClient, reason: R, details: string | undefined) => Promise<unknown>;
  /** Once it's sent (a photo a report hides leaves the album's grid). */
  onSent?: (reason: R) => void;
  /** For a failure that trying again won't mend: the same report as an email. Null for one that might. */
  emailFor?: (error: unknown, reason: string, details: string) => string | null;
  /** The sent page offers to block who it's about (a photo's: never the host's, yours, or for the host). */
  block?: { name: string; run: (api: ApiClient) => Promise<void>; failureText: (error: unknown) => string | null };
}

function aboutMember({ target, name }: MemberSubject): ReportKind<ReportReason> {
  // App v8 U3 uses the first name.
  const first = name.split(" ")[0] || name;
  return {
    title: `Report ${first}`,
    subtitle: name,
    reasons: REPORT_REASONS,
    sent: reportSentBody(first),
    send: (api, reason, details) => reportMember(api, target, { reason, ...(details ? { details } : {}) }),
  };
}

function aboutEvent({ event }: EventSubject): ReportKind<EventReportReason> {
  return {
    title: "Report this event",
    subtitle: event.title,
    reasons: EVENT_REPORT_REASONS,
    sent: EVENT_REPORT_SENT,
    send: async (api, reason, details) => {
      // A ticket doesn't carry its event's id: its page does.
      const eventId = event.eventId ?? (await getEventBySlug(api, event.slug)).id;
      return reportEvent(api, { eventId, reason, ...(details ? { details } : {}) });
    },
    emailFor: (error, reason, details) => {
      // The server's reports are about people only: its tables aren't there yet, or it's from before event reports (it
      // then asks for a person: 400 `fieldErrors.conversationId`).
      const unavailable =
        isRouteMissing(error) || (error instanceof ApiError && (error.body?.code === "profile_extras_unavailable" || error.fieldErrors?.conversationId !== undefined));
      if (!unavailable && !(error instanceof NotFoundError)) return null;
      const body = [reason, details].filter(Boolean).join("\n\n");
      return `${reportEventHref(event.title, event.slug, siteUrl(""), SUPPORT_EMAIL)}&body=${encodeURIComponent(body)}`;
    },
  };
}

/** A message in an event's chat (docs/design/event-chat.md §5.8): the member reasons, and the chat's own words. */
function aboutChatMessage({ chatMessage }: ChatMessageSubject): ReportKind<ReportReason> {
  return {
    title: REPORT_MESSAGE,
    subtitle: chatMessage.name,
    reasons: REPORT_REASONS,
    sent: REPORT_SENT_BODY(chatMessage.name),
    sentTitle: REPORT_SENT_TITLE,
    note: REPORT_NOTE(chatMessage.name),
    send: (api, reason, details) => reportEventChatMessage(api, { chatMessageId: chatMessage.messageId, reason, ...(details ? { details } : {}) }),
  };
}

/**
 * A photo in an event's album (docs/design/event-chat.md §5.11): the photo reasons. Someone in it, or a child, hides it
 * at once: it leaves the grid (the host's stays, marked hidden), and the done page says so.
 */
function aboutAlbumPhoto({ albumPhoto }: AlbumPhotoSubject): ReportKind<PhotoReportReason> {
  const blockable = albumPhoto.blockable;
  const name = albumPhoto.name;
  return {
    title: REPORT_PHOTO,
    subtitle: name,
    reasons: EVENT_PHOTO_REPORT_REASONS,
    sent: (reason) => {
      const line = eventAlbumReportHidesAtOnce(reason) ? REPORT_HIDDEN : REPORT_REVIEW;
      return blockable ? `${line} You can also block ${endSentence(name)}` : line;
    },
    sentTitle: REPORT_SENT_TITLE,
    note: REPORT_NOTE(name),
    send: (api, reason, details) => reportAlbumPhoto(api, { albumPhotoId: albumPhoto.photoId, reason, ...(details ? { details } : {}) }),
    onSent: (reason) => {
      if (!eventAlbumReportHidesAtOnce(reason)) return;
      const feed = existingAlbum(albumPhoto.eventId)?.feed;
      if (albumPhoto.hostView) feed?.markHidden(albumPhoto.photoId, true);
      else feed?.removeWhere((photo) => photo.photoId === albumPhoto.photoId);
    },
    ...(blockable
      ? {
          block: {
            name,
            run: async (api: ApiClient) => {
              await blockMember(api, { chatMemberId: blockable });
              // Their photos leave the album (yours never do).
              existingAlbum(albumPhoto.eventId)?.feed.removeWhere((photo) => !photo.fromYou && photo.uploader.chatMemberId === blockable);
              AccessibilityInfo.announceForAccessibility(`${name} blocked.`);
            },
            // Not in the chat any more: nothing to block, which is what they wanted.
            failureText: (error: unknown) => (albumFailure(error, "block").kind === "gone" ? null : albumErrorText(error, "block")),
          },
        }
      : {}),
  };
}

/**
 * App v8's report page: a reason and anything to add (H9), then its "sent" (H10). About a member from U3, an event
 * from its page or a ticket, a message in an event's chat, or a photo in its album.
 */
export function ReportScreen() {
  const [subject] = useState(() => peopleStore.subject());
  if (!subject) return <NoSubject />;
  if ("event" in subject) return <ReportForm kind={aboutEvent(subject)} />;
  if ("chatMessage" in subject) return <ReportForm kind={aboutChatMessage(subject)} />;
  if ("albumPhoto" in subject) return <ReportForm kind={aboutAlbumPhoto(subject)} />;
  return <ReportForm kind={aboutMember(subject)} />;
}

function useBack() {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace("/"));
}

/** Restored here after the app was closed: what it was about isn't kept. */
function NoSubject() {
  const back = useBack();
  return (
    <SettingsScreen raised title="Report" onBack={back}>
      <StateMessage title="Start your report again" body="Go back to the person or event, then choose Report." action={{ label: "Back", onPress: back }} />
    </SettingsScreen>
  );
}

/** The sent page (H10), with a photo report's "Block {name}" and its confirm. */
function SentScreen({ title, body, block, onDone }: { title: string; body: string; block: ReportKind<string>["block"]; onDone: () => void }) {
  const api = useApiClient();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const confirm = () => {
    if (!api || !block || busy) return;
    setBusy(true);
    setFailed(null);
    block.run(api).then(onDone, (error: unknown) => {
      setBusy(false);
      const text = block.failureText(error);
      if (text === null) return onDone();
      setFailed(text);
      AccessibilityInfo.announceForAccessibility(text);
    });
  };
  return (
    <ResultScreen
      title={title}
      body={body}
      action={{ label: "Done", onPress: onDone }}
      secondary={block ? { label: `Block ${block.name}`, hint: `Asks before blocking ${block.name}`, onPress: () => setAsking(true) } : undefined}
    >
      {block ? (
        <DialogSheet
          visible={asking}
          title={`Block ${block.name}?`}
          body={BLOCK_BODY}
          secondary={{ label: "Cancel", onPress: () => !busy && setAsking(false) }}
          primary={{ label: "Block", variant: "danger", hint: `Blocks ${block.name}`, onPress: confirm }}
          dismissLabel="Cancel"
          busyLabel={busy ? "Blocking…" : undefined}
          onDismiss={() => !busy && setAsking(false)}
        >
          {failed ? (
            <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.blockFailed}>
              {failed}
            </AppText>
          ) : null}
        </DialogSheet>
      ) : null}
    </ResultScreen>
  );
}

function ReportForm<R extends string>({ kind }: { kind: ReportKind<R> }) {
  const api = useApiClient();
  const back = useBack();
  const [reason, setReason] = useState<R | null>(null);
  const [details, setDetails] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [state, setState] = useState<"form" | "sending" | "sent">("form");
  const fail = (text: string) => {
    setFailed(text);
    AccessibilityInfo.announceForAccessibility(text);
  };
  const over = Array.from(details.trim()).length - DETAILS_MAX;

  const send = () => {
    if (!api || state === "sending") return;
    if (!reason) return fail(REASON_ERROR);
    if (over > 0) return fail(`Your details are ${over} characters too long.`);
    setFailed(null);
    setEmail(null);
    setState("sending");
    const words = details.trim();
    kind.send(api, reason, words || undefined).then(
      () => {
        setState("sent");
        kind.onSent?.(reason);
      },
      (error: unknown) => {
        setState("form");
        const mail = kind.emailFor?.(error, kind.reasons.find((option) => option.value === reason)?.label ?? "", words) ?? null;
        setEmail(mail);
        if (mail) return fail(EMAIL_INSTEAD);
        fail(error instanceof ApiError && error.status < 500 && error.message ? error.message : REPORT_FAILED);
      },
    );
  };

  if (state === "sent") {
    const body = typeof kind.sent === "string" ? kind.sent : reason ? kind.sent(reason) : "";
    return <SentScreen title={kind.sentTitle ?? "Thanks for telling us"} body={body} block={kind.block} onDone={back} />;
  }

  return (
    <SettingsScreen
      raised
      title={kind.title}
      subtitle={kind.subtitle}
      onBack={back}
      action={
        <PageAction>
          {failed ? (
            <AppText variant="fBodyS" tone="danger" selectable>
              {failed}
            </AppText>
          ) : null}
          {email ? (
            <Button hug variant="signal" label={EMAIL_REPORT} hint="Opens your email app" onPress={() => void Linking.openURL(email).catch(() => fail(NO_MAIL_APP))} />
          ) : (
            <Button hug variant="signal" label="Send report" busy={state === "sending"} busyLabel="Sending…" onPress={send} />
          )}
        </PageAction>
      }
    >
      <View style={styles.form}>
        <AppText variant="fTitleM" accessibilityRole="header">
          What’s wrong?
        </AppText>
        <View style={styles.reasons} accessibilityRole="radiogroup" accessibilityLabel="What’s wrong?">
          {kind.reasons.map((option) => {
            const chosen = reason === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ checked: chosen }}
                onPress={() => {
                  setReason(option.value);
                  setFailed(null);
                  setEmail(null);
                }}
                style={[styles.reason, chosen && styles.chosen]}
              >
                <AppText variant="fBodyS" style={styles.reasonLabel}>
                  {option.label}
                </AppText>
                <View style={[styles.ring, chosen && styles.ringOn]}>{chosen ? <View style={styles.hole} /> : null}</View>
              </Pressable>
            );
          })}
        </View>
        <TextField subtle label="Tell us more (optional)" value={details} onChangeText={setDetails} multiline minHeight={87} help={over > 0 ? `${over} over` : undefined} />
        {kind.note ? (
          <AppText variant="fBodyS" tone="muted">
            {kind.note}
          </AppText>
        ) : null}
        <TextLink label="How we use reports" hint="Opens our privacy policy" onPress={() => openSitePage(privacyUrl())} />
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
  blockFailed: { marginTop: space(1) },
  reasons: { rowGap: space(1) },
  // H9's `App / Option`: 58 tall, radius 8, 16 in, the choice's ring at the right.
  reason: { minHeight: 58, flexDirection: "row", alignItems: "center", columnGap: space(2), paddingHorizontal: space(2), borderWidth: 1, borderRadius: radius.control, borderColor: figma.line },
  chosen: { borderColor: brand.signal },
  reasonLabel: { flex: 1 },
  ring: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: figma.line, alignItems: "center", justifyContent: "center" },
  ringOn: { borderColor: brand.signal, backgroundColor: brand.signal },
  hole: { width: 10, height: 10, borderRadius: 5, backgroundColor: figma.raised },
});
