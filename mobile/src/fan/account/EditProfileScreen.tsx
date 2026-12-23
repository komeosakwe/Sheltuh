import { useNavigation, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, BackHandler, View, type TextInputInstance } from "react-native";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { clearMyUsername, setMyUsername } from "~/api/me";
import { createMyProfile, updateMyProfile } from "~/api/profile";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { MemberPhoto } from "~/fan/people/MemberPhoto";
import { ProfileCover } from "~/fan/people/ProfileParts";
import { formatEventDateShort, PLATFORM_TIME_ZONE, type AccountSummary, type ProfileRecord } from "~/shared";
import { announceQueued, useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Checkbox } from "~/ui/Checkbox";
import { DialogSheet } from "~/ui/DialogSheet";
import { StateMessage } from "~/ui/StateMessage";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { ToggleRow } from "~/ui/Toggle";
import { bioLabel, errorsFrom, fieldsOf, hasExtras, instagramLink, profileChanges, profileErrors, usernameOf, type ProfileErrors, type ProfileFields } from "./profile-form";
import { InterestChips, LinkFields } from "./ProfileExtrasFields";
import { ProfileImageButtons } from "./ProfileImageButtons";
import { PageAction, SettingsScreen } from "./SettingsScreen";
import { useMyAccount } from "./useMyAccount";
import { useMyProfile } from "./useMyProfile";

export const SUSPENDED_PROFILE = "Your profile is suspended, so it can’t be changed or shown to other members.";
const SAVE_FAILED = "Couldn’t save your profile. Try again.";

export const SHOW_PROFILE = "Show my profile";
export const SHOW_PROFILE_HELP = "Other members can open it and see your photo, cover, bio, links, interests and what you’re going to. Never your email. It has to be on to follow people.";
/** A server that doesn't have them yet (503 `profile_extras_unavailable`), or a first save that found out. */
export const EXTRAS_UNAVAILABLE = "Spotify, links and interests can’t be saved yet. Everything else is saved.";
const USERNAME_FAILED = "Couldn’t load your username.";

/**
 * Edit profile (App v8 F2): the cover and photo (ProfileImageButtons), then name, username, bio, links and interests, with Save
 * held at the bottom. The first save makes the profile, which takes the person's own tick that they're 18 or over; the
 * photo and cover come after it. On a server without them yet, the cover, Spotify, links and interests aren't there.
 * Under what F2 draws: "Show my profile", whether other members can open it (Privacy, F6, has no switch for it). Going back with something typed asks first (F2d).
 */
export function EditProfileScreen() {
  const api = useApiClient();
  const router = useRouter();
  const navigation = useNavigation();
  const { state: auth } = useAuth();
  const { state, reload, set } = useMyProfile(api);
  const account = useMyAccount(auth.status === "signed-in" ? api : null);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/me"));
  const back = () => (dirty ? setAsking(true) : leave());

  // With something typed, neither the swipe back nor Android's back leaves without asking.
  // The option is set only when it changes: setting it hands out a new `navigation` (Expo Router 58.1, useDeleteFlow).
  const swipeOff = useRef(false);
  useEffect(() => {
    if (swipeOff.current === dirty) return;
    swipeOff.current = dirty;
    navigation.setOptions({ gestureEnabled: !dirty });
  }, [navigation, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setAsking(true);
      return true;
    });
    return () => subscription.remove();
  }, [dirty]);

  const discard = (
    <DialogSheet
      visible={asking}
      title="Discard changes?"
      body="What you’ve changed hasn’t been saved."
      secondary={{
        label: "Discard",
        onPress: () => {
          setAsking(false);
          leave();
        },
      }}
      primary={{ label: "Keep editing", onPress: () => setAsking(false) }}
      onDismiss={() => setAsking(false)}
    />
  );

  const unconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  if (!unconfirmed && state.status === "ready" && !state.profile?.suspended && account.state.status !== "loading") {
    return (
      <>
        <ProfileForm
          // A profile made meanwhile (its first save) keeps the form's own state: the fields are what was just sent.
          profile={state.profile}
          account={account.state.status === "ready" ? account.state.account : null}
          onRetryAccount={account.reload}
          onAccount={account.set}
          onBack={back}
          onDirty={setDirty}
          onProfile={set}
          onDone={() => {
            announceQueued("Profile saved");
            leave();
          }}
        />
        {discard}
      </>
    );
  }
  return (
    <SettingsScreen title="Edit profile" onBack={back}>
      {unconfirmed ? (
        <ConfirmEmailState purpose="to make a profile" />
      ) : state.status === "error" ? (
        <StateMessage alert title="Couldn’t load your profile" body={state.message} action={{ label: "Try again", onPress: reload }} />
      ) : state.status === "ready" && state.profile?.suspended ? (
        <StateMessage title="Profile suspended" body={SUSPENDED_PROFILE} />
      ) : (
        <TabPlaceholder label="Loading your profile" />
      )}
    </SettingsScreen>
  );
}

/** The fields an error can put the keyboard in, top to bottom. */
const FIELDS = ["displayName", "username", "bio", "instagramHandle", "spotifyPath"] as const;

function ProfileForm({
  profile,
  account,
  onRetryAccount,
  onAccount,
  onBack,
  onDirty,
  onProfile,
  onDone,
}: {
  profile: ProfileRecord | null;
  /** The username, or null when it couldn't be read: then it can't be changed here. */
  account: AccountSummary | null;
  onRetryAccount: () => void;
  onAccount: (account: AccountSummary) => void;
  onBack: () => void;
  onDirty: (dirty: boolean) => void;
  onProfile: (profile: ProfileRecord | null) => void;
  onDone: () => void;
}) {
  const api = useApiClient();
  const { recheckSession } = useAuth();
  const [fields, setFields] = useState<ProfileFields>(() => fieldsOf(profile, account?.username));
  // The username read on a second try: it joins the form without losing what's been typed.
  const [read, setRead] = useState(account !== null);
  if (account && !read) {
    setRead(true);
    setFields((current) => ({ ...current, username: account.username ?? "" }));
  }
  const [adult, setAdult] = useState(false);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const inputs = useRef<Record<string, TextInputInstance | null>>({});
  useAnnouncement(failed);
  useAnnouncement(imageFailed);
  const isNew = profile === null;
  const extras = profile === null || hasExtras(profile);
  const username = usernameOf(fields.username);
  const usernameChanged = account !== null && username !== (account.username ?? "");
  const changed = usernameChanged || Object.keys(profileChanges(profile, fields)).length > 0;
  // The API's 30 days between changes: said, and the field held, until then.
  const held = account?.usernameChangeableAt;
  useEffect(() => onDirty(changed || (isNew && adult)), [onDirty, changed, isNew, adult]);

  const edit = (change: Partial<ProfileFields>) => {
    setFields((current) => ({ ...current, ...change }));
    setFailed(null);
  };

  /** Shows the errors, says the first and puts the keyboard in its field. */
  const showErrors = (next: ProfileErrors) => {
    setErrors(next);
    const field = FIELDS.find((name) => next[name]);
    const link = Object.keys(next.links ?? {})[0];
    const said = field ? next[field] : link !== undefined ? next.links?.[Number(link)] : (next.interests ?? next.adult);
    if (said) AccessibilityInfo.announceForAccessibility(said);
    if (field) inputs.current[field]?.focus();
    else if (link !== undefined) inputs.current[`links.${link}`]?.focus();
  };

  const save = async () => {
    if (!api || saving) return;
    // Nothing to send: Save is always there (F2), and leaves as Back does.
    if (!changed && !isNew) {
      onBack();
      return;
    }
    const wrong = profileErrors(fields, !isNew || adult);
    if (Object.keys(wrong).length > 0) {
      showErrors(wrong);
      return;
    }
    setErrors({});
    setFailed(null);
    setSaving(true);
    try {
      let current = profile;
      if (!current) {
        current = await createMyProfile(api, fields.displayName.trim());
        // Made, even if the rest below doesn't save: the next Save only sends what's left.
        onProfile(current);
      }
      const changes = profileChanges(current, fields);
      // Made on a server without them: what was typed there has nowhere to go, and says so rather than going quietly.
      const lost = isNew && !hasExtras(current) && (fields.spotifyPath.trim() !== "" || fields.links.some((link) => link.trim()) || fields.interests.length > 0);
      if (Object.keys(changes).length > 0) onProfile(await updateMyProfile(api, changes));
      if (usernameChanged && account) {
        if (username) onAccount(await setMyUsername(api, username));
        else {
          await clearMyUsername(api);
          onAccount({ ...account, username: undefined });
        }
      }
      if (lost) {
        setFailed(EXTRAS_UNAVAILABLE);
        return;
      }
      onDirty(false);
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors) {
        const refused = errorsFrom(error.fieldErrors);
        if (refused) {
          showErrors(refused);
          return;
        }
      }
      const code = error instanceof ApiError ? error.body?.code : undefined;
      if (error instanceof ApiError && (code === "username_taken" || code === "username_change_too_soon")) {
        showErrors({ username: error.message });
        return;
      }
      if (code === "profile_extras_unavailable") {
        setFailed(error instanceof ApiError ? error.message : SAVE_FAILED);
        return;
      }
      if (error instanceof ApiError && error.status === 401) void recheckSession().catch(() => undefined);
      // Deleted meanwhile (on the website): the next Save makes it again, which needs the tick.
      if (error instanceof ApiError && error.status === 404) onProfile(null);
      setFailed(error instanceof ApiError ? (error.status === 0 ? error.message || OFFLINE_MESSAGE : error.status < 500 ? error.message : SAVE_FAILED) : SAVE_FAILED);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsScreen
      title="Edit profile"
      onBack={onBack}
      cover={
        <ProfileCover
          underHeader
          photo={<MemberPhoto name={profile?.displayName ?? fields.displayName} path={profile?.hasAvatar ? profile.avatarUrl : undefined} size={88} />}
          cover={profile}
          action={profile ? <ProfileImageButtons api={api} profile={profile} disabled={saving} onBusy={setImageBusy} onProfile={onProfile} onFailed={setImageFailed} /> : null}
        />
      }
      action={
        <PageAction line>
          <Button hug size="m" variant="signal" label="Save" busy={saving} busyLabel="Saving…" disabled={imageBusy} onPress={() => void save()} />
        </PageAction>
      }
    >
      {imageFailed ? (
        <AppText variant="fBodyS" tone="danger">
          {imageFailed}
        </AppText>
      ) : null}
      {isNew ? (
        <AppText variant="fBodyS" tone="muted">
          Other ticket holders see your name on Who’s going lists you join. Never your email.
        </AppText>
      ) : null}
      <TextField
        ref={(input) => {
          inputs.current.displayName = input;
        }}
        label="Name"
        value={fields.displayName}
        onChangeText={(displayName) => edit({ displayName })}
        error={errors.displayName}
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        onSubmitEditing={() => (account && !held ? inputs.current.username : inputs.current.bio)?.focus()}
        minHeight={60}
      />
      {account ? (
        <TextField
          ref={(input) => {
            inputs.current.username = input;
          }}
          label="Username"
          value={fields.username}
          onChangeText={(text) => edit({ username: text })}
          error={errors.username}
          help={held ? `You can change it again from ${formatEventDateShort(held, PLATFORM_TIME_ZONE)}.` : undefined}
          editable={!held}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
          onSubmitEditing={() => inputs.current.bio?.focus()}
          minHeight={60}
        />
      ) : (
        <View>
          <AppText variant="fBodyS" tone="muted">
            {USERNAME_FAILED}
          </AppText>
          <TextLink role="button" label="Try again" onPress={onRetryAccount} />
        </View>
      )}
      <TextField
        ref={(input) => {
          inputs.current.bio = input;
        }}
        label={bioLabel(fields.bio)}
        value={fields.bio}
        onChangeText={(bio) => edit({ bio })}
        error={errors.bio}
        multiline
        minHeight={81}
      />
      <AppText variant="fMonoRegular" tone="muted" accessibilityRole="header">
        Links · open outside Sheltüh
      </AppText>
      <TextField
        ref={(input) => {
          inputs.current.instagramHandle = input;
        }}
        label="Instagram"
        value={fields.instagramHandle}
        onChangeText={(instagramHandle) => edit({ instagramHandle })}
        onEndEditing={() => edit({ instagramHandle: instagramLink(fields.instagramHandle) })}
        error={errors.instagramHandle}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        minHeight={60}
      />
      {extras ? (
        <>
          <LinkFields fields={fields} errors={errors} onEdit={edit} inputRef={(name) => (input) => void (inputs.current[name] = input)} />
          <InterestChips fields={fields} error={errors.interests} onEdit={edit} />
        </>
      ) : null}
      {isNew ? (
        <View>
          <Checkbox label="I’m 18 or over" checked={adult} onChange={setAdult} />
          {errors.adult ? (
            <AppText variant="bodyS" tone="danger">
              {errors.adult}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {failed ? (
        <AppText variant="fBodyS" tone="danger">
          {failed}
        </AppText>
      ) : null}
      <ToggleRow row title={SHOW_PROFILE} help={SHOW_PROFILE_HELP} value={fields.visible} onChange={(visible) => edit({ visible })} />
    </SettingsScreen>
  );
}
