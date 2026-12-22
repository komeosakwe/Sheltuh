import { useNavigation, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, BackHandler, StyleSheet, View, type TextInputInstance } from "react-native";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { createMyProfile, updateMyProfile } from "~/api/profile";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { LINK_FAILED_MESSAGE, openInAppBrowser } from "~/fan/open-link";
import { MemberPhoto } from "~/fan/people/MemberPhoto";
import type { ProfileRecord } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued, useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Checkbox } from "~/ui/Checkbox";
import { DialogSheet } from "~/ui/DialogSheet";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { bioCount, fieldsOf, instagramName, profileChanges, profileErrors, type ProfileErrors, type ProfileFields } from "./profile-form";
import { SettingsScreen } from "./SettingsScreen";
import { useMyProfile } from "./useMyProfile";

export const SUSPENDED_PROFILE = "Your profile is suspended, so it can’t be changed or shown to other members.";
const SAVE_FAILED = "Couldn’t save your profile. Try again.";

/**
 * Edit profile (App v8 F2): what the API keeps for a member, their name, a bio and an Instagram username. The first
 * save makes the profile, which takes the person's own tick that they're 18 or over. The photo is shown here and
 * changed on the website. (The Figma's banner, extra links and interests have no API.) Going back with something
 * typed asks first (F2d).
 */
export function EditProfileScreen() {
  const api = useApiClient();
  const router = useRouter();
  const navigation = useNavigation();
  const { state: auth } = useAuth();
  const { state, reload, set } = useMyProfile(api);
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

  const unconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  return (
    <SettingsScreen title="Edit profile" onBack={back}>
      {unconfirmed ? (
        <ConfirmEmailState purpose="to make a profile" />
      ) : state.status === "loading" ? (
        <TabPlaceholder label="Loading your profile" />
      ) : state.status === "error" ? (
        <StateMessage alert title="Couldn’t load your profile" body={state.message} action={{ label: "Try again", onPress: reload }} />
      ) : state.profile?.suspended ? (
        <StateMessage title="Profile suspended" body={SUSPENDED_PROFILE} />
      ) : (
        <ProfileForm
          // A profile made meanwhile (its first save) keeps the form's own state: the fields are what was just sent.
          profile={state.profile}
          onDirty={setDirty}
          onProfile={set}
          onDone={() => {
            announceQueued("Profile saved");
            leave();
          }}
        />
      )}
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
    </SettingsScreen>
  );
}

function ProfileForm({
  profile,
  onDirty,
  onProfile,
  onDone,
}: {
  profile: ProfileRecord | null;
  onDirty: (dirty: boolean) => void;
  onProfile: (profile: ProfileRecord | null) => void;
  onDone: () => void;
}) {
  const api = useApiClient();
  const { recheckSession } = useAuth();
  const [fields, setFields] = useState<ProfileFields>(() => fieldsOf(profile));
  const [adult, setAdult] = useState(false);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const inputs = useRef<Partial<Record<keyof ProfileFields, TextInputInstance | null>>>({});
  useAnnouncement(failed);
  const isNew = profile === null;
  const changed = Object.keys(profileChanges(profile, fields)).length > 0;
  useEffect(() => onDirty(changed || (isNew && adult)), [onDirty, changed, isNew, adult]);

  const edit = (change: Partial<ProfileFields>) => {
    setFields((current) => ({ ...current, ...change }));
    setFailed(null);
  };

  /** Shows the errors, says the first and puts the keyboard in its field. */
  const showErrors = (next: ProfileErrors) => {
    setErrors(next);
    const first = (["displayName", "bio", "instagramHandle"] as const).find((field) => next[field]);
    const said = first ? next[first] : next.adult;
    if (said) AccessibilityInfo.announceForAccessibility(said);
    if (first) inputs.current[first]?.focus();
  };

  const save = async () => {
    if (!api || saving) return;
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
      if (Object.keys(changes).length > 0) onProfile(await updateMyProfile(api, changes));
      onDirty(false);
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors) {
        const { displayName, bio, instagramHandle, adultConfirmed } = error.fieldErrors;
        if (displayName || bio || instagramHandle || adultConfirmed) {
          showErrors({ displayName, bio, instagramHandle, adult: adultConfirmed });
          return;
        }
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
    <View style={styles.form}>
      {isNew ? (
        <AppText variant="fBodyS" tone="muted">
          Other ticket holders see your name on Who’s going lists you join. Never your email.
        </AppText>
      ) : (
        <View style={styles.photo}>
          <MemberPhoto name={profile.displayName} path={profile.hasAvatar ? profile.avatarUrl : undefined} size={88} />
          <View style={styles.photoWords}>
            <TextLink
              label={profile.hasAvatar ? "Change photo on our website" : "Add a photo on our website"}
              hint="Opens in the app. Sign in there with the same account."
              onPress={() => {
                setLinkFailed(false);
                openInAppBrowser(siteUrl("/account")).catch(() => setLinkFailed(true));
              }}
            />
            {linkFailed ? (
              <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
                {LINK_FAILED_MESSAGE}
              </AppText>
            ) : null}
          </View>
        </View>
      )}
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
        onSubmitEditing={() => inputs.current.bio?.focus()}
      />
      <TextField
        ref={(input) => {
          inputs.current.bio = input;
        }}
        label="Bio (optional)"
        value={fields.bio}
        onChangeText={(bio) => edit({ bio })}
        error={errors.bio}
        help={bioCount(fields.bio)}
        multiline
        minHeight={81}
      />
      <TextField
        ref={(input) => {
          inputs.current.instagramHandle = input;
        }}
        label="Instagram username (optional)"
        value={fields.instagramHandle}
        onChangeText={(instagramHandle) => edit({ instagramHandle })}
        onEndEditing={() => edit({ instagramHandle: instagramName(fields.instagramHandle) })}
        error={errors.instagramHandle}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
      />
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
      <Button hug size="m" variant="signal" label="Save" busy={saving} busyLabel="Saving…" disabled={!changed && !isNew} onPress={() => void save()} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
  photo: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  photoWords: { flex: 1 },
});
