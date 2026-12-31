import { useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { joinEventChat } from "~/api/event-chat";
import { createMyProfile } from "~/api/profile";
import { useMyProfile } from "~/fan/account/useMyProfile";
import { ADD_ADULT_ERROR, addYourselfFailure } from "~/fan/people/AddYourself";
import { MemberPhoto } from "~/fan/people/MemberPhoto";
import { DISPLAY_NAME_MAX, EVENT_CHAT_RULES, validateDisplayName, type EventChatState } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Checkbox } from "~/ui/Checkbox";
import { Dots } from "~/ui/Dots";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { Sheet } from "~/ui/Sheet";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import {
  JOIN_BUTTON,
  JOIN_CHANGE,
  JOIN_NOTE,
  JOIN_RULES,
  JOIN_SHOW_AS,
  JOIN_TITLE,
  JOINING,
  joinFailure,
  timingLine,
} from "./chat-words";

/** The numbered community rules (§5.2 item 4): a list, each rule with its number in a 24 column. */
export function RulesList() {
  const palette = usePalette();
  return (
    <View accessibilityRole="list">
      {EVENT_CHAT_RULES.map((rule, at) => (
        <View key={rule} style={[styles.rule, at === 0 ? styles.firstRule : [styles.ruleLine, { borderTopColor: palette.surfaceBorder }]]}>
          <AppText variant="metaM" tone="muted" style={styles.number}>
            {at + 1}
          </AppText>
          <AppText style={styles.ruleText}>{rule}</AppText>
        </View>
      ))}
    </View>
  );
}

interface Props {
  visible: boolean;
  api: ApiClient;
  chat: EventChatState;
  /** "{Event title} · {Sat 14 Nov}", under the title; null when the event isn't read. */
  subtitle: string | null;
  /** The host's name, which a host posts as. */
  hostName: string | null;
  now: Date;
  zone: string;
  onClose: () => void;
  /** In: the chat's state as the join gave it back. */
  onJoined: (chat: EventChatState) => void;
  /** 404: the chat isn't there for this account any more. */
  onNotFound: () => void;
  /** Change: the profile editor (the sheet makes way for it, and the screen opens it again on the way back). */
  onEditProfile: () => void;
  /** An unconfirmed email: the code to confirm it (the sheet makes way for the code screen). */
  onConfirmEmail: () => void;
}

/**
 * "Join the chat" (docs/design/event-chat.md §5.2): who you'll show as (or, with no profile yet, the name and the 18+
 * tick that make one, as Who's Going's AddYourself asks them), the community rules joining accepts, what others see and
 * when it closes, then Join chat pinned at the foot. Never disabled: a missing name or tick says so on its field.
 */
export function JoinSheet({ visible, api, chat, subtitle, hostName, now, zone, onClose, onJoined, onNotFound, onEditProfile, onConfirmEmail }: Props) {
  const host = chat.me.isHost;
  const { state: profile, reload } = useMyProfile(host ? null : api);
  const needsProfile = !host && (chat.me.joinBlocked === "no_profile" || (profile.status === "ready" && profile.profile === null));
  const [name, setName] = useState("");
  const [adult, setAdult] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; adult?: string }>({});
  const [failure, setFailure] = useState<{ text: string; unconfirmed?: true } | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (next: { text: string; unconfirmed?: true }) => {
    setFailure(next);
    AccessibilityInfo.announceForAccessibility(next.text);
  };

  const join = async () => {
    if (busy) return;
    setFailure(null);
    if (needsProfile) {
      const nameProblem = validateDisplayName(name);
      if (nameProblem || !adult) {
        const errors = { ...(nameProblem ? { name: nameProblem } : {}), ...(adult ? {} : { adult: ADD_ADULT_ERROR }) };
        setFieldErrors(errors);
        AccessibilityInfo.announceForAccessibility(errors.name ?? errors.adult ?? "");
        return;
      }
    }
    setFieldErrors({});
    setBusy(true);
    try {
      if (needsProfile) {
        try {
          await createMyProfile(api, name.trim());
        } catch (error) {
          const refused = addYourselfFailure(error);
          setBusy(false);
          if (refused.name || refused.adult) setFieldErrors({ name: refused.name, adult: refused.adult });
          if (error instanceof ApiError && error.status === 403 && !error.body?.code) return fail(joinFailure(error) ?? { text: refused.message ?? "" });
          return fail({ text: refused.message ?? refused.name ?? refused.adult ?? "" });
        }
      }
      const joined = await joinEventChat(api, chat.eventId);
      setBusy(false);
      onJoined(joined);
    } catch (error) {
      setBusy(false);
      const refused = joinFailure(error);
      if (!refused) return onNotFound();
      if (error instanceof ApiError && error.body?.code === "no_profile") reload();
      fail(refused);
    }
  };

  const me = profile.status === "ready" ? profile.profile : null;
  return (
    <Sheet
      visible={visible}
      title={JOIN_TITLE}
      subtitle={subtitle ?? undefined}
      onClose={onClose}
      keyboard={needsProfile}
      primary={{ label: JOIN_BUTTON, onPress: () => void join(), busy, busyLabel: JOINING }}
      primaryFull
    >
      <View style={styles.block}>
        <AppText variant="label" tone="muted">
          {JOIN_SHOW_AS}
        </AppText>
        {host ? (
          <View style={styles.who} accessible accessibilityLabel={`${hostName ?? "The host"}, host`}>
            <MemberPhoto name={hostName ?? "Host"} path={undefined} size={40} />
            <AppText variant="itemTitle" style={styles.name}>
              {hostName ?? "The host"}
            </AppText>
            <Dots />
            <AppText variant="tag">Host</AppText>
          </View>
        ) : needsProfile ? (
          <View style={styles.form}>
            <TextField
              label="Display name"
              value={name}
              onChangeText={(next) => {
                setName(next);
                if (fieldErrors.name) setFieldErrors({ ...fieldErrors, name: undefined });
              }}
              error={fieldErrors.name}
              autoComplete="nickname"
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={DISPLAY_NAME_MAX * 4}
            />
            <View>
              <Checkbox
                label="I’m 18 or older"
                checked={adult}
                onChange={(next) => {
                  setAdult(next);
                  if (fieldErrors.adult) setFieldErrors({ ...fieldErrors, adult: undefined });
                }}
              />
              {fieldErrors.adult ? (
                <AppText variant="bodyS" tone="danger">
                  {fieldErrors.adult}
                </AppText>
              ) : null}
            </View>
          </View>
        ) : me ? (
          <View style={styles.who}>
            <MemberPhoto name={me.displayName} path={me.hasAvatar ? me.avatarThumbUrl : undefined} size={40} />
            <AppText variant="itemTitle" style={styles.name}>
              {me.displayName}
            </AppText>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${JOIN_CHANGE} your display name`}
              accessibilityHint="Opens Edit profile"
              onPress={onEditProfile}
              style={({ pressed }) => [styles.change, pressed && styles.pressed]}
            >
              <AppText variant="label" style={styles.underline}>
                {JOIN_CHANGE}
              </AppText>
            </Pressable>
          </View>
        ) : profile.status === "error" ? (
          <View>
            <AppText variant="bodyS" tone="danger">
              {profile.message}
            </AppText>
            <TextLink role="button" label="Try again" onPress={reload} />
          </View>
        ) : (
          <View style={styles.who} accessible accessibilityLabel="Loading your profile" accessibilityState={{ busy: true }} />
        )}
      </View>
      <View style={styles.block}>
        <AppText variant="label" tone="muted">
          {JOIN_RULES}
        </AppText>
        <RulesList />
      </View>
      <View style={styles.notes}>
        <AppText variant="bodyS" tone="muted">
          {JOIN_NOTE}
        </AppText>
        <AppText variant="bodyS" tone="muted">
          {timingLine(chat, now, zone)}
        </AppText>
        <TextLink label="Privacy Policy" hint="Opens our privacy policy" onPress={() => openSitePage(privacyUrl())} />
      </View>
      {failure ? (
        <View style={styles.failure}>
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {failure.text}
          </AppText>
          {failure.unconfirmed ? <TextLink role="button" label="Send code" onPress={onConfirmEmail} /> : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  block: { rowGap: space(1) },
  who: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  name: { flex: 1 },
  change: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "flex-end" },
  underline: { textDecorationLine: "underline" },
  pressed: { opacity: 0.7 },
  form: { rowGap: space(2) },
  rule: { flexDirection: "row", paddingVertical: space(1) },
  firstRule: { paddingTop: 0 },
  ruleLine: { borderTopWidth: 1 },
  number: { width: 24 },
  ruleText: { flex: 1 },
  notes: { rowGap: space(1) },
  failure: { rowGap: space(0.5) },
});
